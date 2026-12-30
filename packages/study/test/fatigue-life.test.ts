import { type FatigueData, inUnits, materialLibrary } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type CurveUse,
  curveUse,
  dutyFactor,
  evaluateFatigue,
  fatigueVerdictOf,
  marinFactors,
  marinProduct,
  signedEquivalent,
  checkStudy,
} from "../src"
import { apply, bracketStudy } from "./helpers"

/*
 * Stress-life fatigue at the study's boundary (packages/study/src/fatigue): the curve, Marin's
 * factors, mean stress, Miner's rule and the verdict, against hand calculations from Budynas and
 * Nisbett, _Shigley's Mechanical Engineering Design_, 10th ed., re-derived here from the book's
 * inputs (their rounded intermediate values give answers a percent or two away).
 */

const KSI = 6.894757
const ksi = (v: number) => v * KSI
const mpa = (v: number) => inUnits("pressure", v)

/** Shigley's estimated S-N line: Se' and f, everything else from the ultimate strength. */
const endurance = (limitKsi: number, f: number): FatigueData => ({
  curve: { kind: "endurance", limit: mpa(ksi(limitKsi)), f },
  conditions: "test curve",
  source: "test",
})

const useOf = (
  data: FatigueData,
  ultimate: number,
  opts: Partial<{
    marin: number
    meanStress: "goodman" | "gerber" | "soderberg"
    yield: number
  }> = {},
): CurveUse =>
  Result.getOrThrow(
    curveUse(data, {
      ultimate,
      yield: opts.yield ?? null,
      meanStress: opts.meanStress ?? "goodman",
      marin: opts.marin ?? 1,
    }),
  )

/** Shigley eqs. 6-14 to 6-16: N = (σ / a)^(1/b), a = (f Su)² / Se, b = −log(f Su / Se) / 3. */
const shigleyLife = (sigma: number, su: number, se: number, f: number) => {
  const a = (f * su) ** 2 / se
  const b = -Math.log10((f * su) / se) / 3
  return (sigma / a) ** (1 / b)
}

const lifeOf = (use: CurveUse, amplitude: number, mean = 0) => {
  const r = use.life(amplitude, mean)
  return r.kind === "life" ? r.cycles : r
}

describe("an endurance-limit curve (Shigley Example 6-2: 1050 HR, Su 90 kpsi, S'e 45 kpsi, f 0.86)", () => {
  const use = useOf(endurance(45, 0.86), ksi(90))

  it("gives the book's endurance strength at 10⁴ cycles", () => {
    // Shigley: Sf = 133.1·(10⁴)^−0.0785 = 64.6 kpsi.
    expect(lifeOf(use, ksi(64.6))).toBeCloseTo(1e4, -3)
  })

  it("gives the life at 48 kpsi from the same line", () => {
    const want = shigleyLife(ksi(48), ksi(90), ksi(45), 0.86)
    expect(lifeOf(use, ksi(48))).toBeCloseTo(want, -1)
  })

  it("predicts no failure below the endurance limit, and refuses fewer than 10³ cycles", () => {
    expect(use.life(ksi(44), 0)).toEqual({ kind: "endless" })
    expect(use.life(ksi(85), 0)).toEqual({ kind: "short", cycles: 1e3 })
  })
})

describe("Marin's factors (Shigley §6-9)", () => {
  it("match the book's formulas and tables", () => {
    const f = marinFactors({
      surface: "machined",
      reliability: 0.9,
      loading: "bending",
      size: 20,
      ultimate: ksi(100),
      test: "rotatingBending",
    })
    // Example 6-12: machined, Su = 100 kpsi gives ka = 2.70·100^−0.265 = 0.797 (kpsi form).
    expect(f.surface).toBeCloseTo(0.797, 2)
    expect(f.reliability).toBe(0.897)
    expect(f.size).toBeCloseTo(1.24 * 20 ** -0.107, 6)
    expect(f.load).toBe(1)
  })

  it("apply the load and size factors to rotating-bending data only", () => {
    const axial = marinFactors({
      surface: "polished",
      reliability: 0.5,
      loading: "axial",
      size: 20,
      ultimate: 500,
      test: "rotatingBending",
    })
    expect([axial.load, axial.size]).toEqual([0.85, 1])
    const fromAxialTests = marinFactors({
      surface: "polished",
      reliability: 0.5,
      loading: "axial",
      size: 20,
      ultimate: 500,
      test: "axial",
    })
    expect(marinProduct(fromAxialTests)).toBe(1)
  })
})

describe("mean stress (Shigley §6-12 and §6-14)", () => {
  // Example 6-12 with Kf = 1: 1050 CD bar, Su 100 kpsi, Sy 84 kpsi, S'e 50 kpsi, machined, axial;
  // 1.5 in diameter, 0 to 16 kip, so σa = σm = 8 kip / 1.767 in².
  const su = ksi(100)
  const area = (Math.PI * 1.5 ** 2) / 4
  const sa = ksi(8 / area)
  const ka = 2.7 * 100 ** -0.265
  const marin = ka * 0.85
  const se = marin * ksi(50)
  const data = endurance(50, 0.9)

  it("finds Goodman's factor nf = 1 / (σa/Se + σm/Su) (eq. 6-41) by bisection", () => {
    const use = useOf(data, su, { marin: Number(marin.toFixed(9)) })
    const nf = dutyFactor(use, 2 * sa, [{ scale: 1, ratio: 0, cycles: 1e6 }])
    expect(nf).toBeCloseTo(1 / (sa / se + sa / su), 4)
  })

  it("finds Gerber's factor (eq. 6-42); with Kf = 1.85 it is the book's 3.68", () => {
    const sak = 1.85 * sa
    const use = useOf(data, su, { marin, meanStress: "gerber" })
    const nf = dutyFactor(use, 2 * sak, [{ scale: 1, ratio: 0, cycles: 1e6 }])
    const want =
      0.5 * (su / sak) ** 2 * (sak / se) * (-1 + Math.sqrt(1 + ((2 * sak * se) / (su * sak)) ** 2))
    expect(nf).toBeCloseTo(want, 4)
    expect(nf).toBeCloseTo(3.68, 1)
  })

  it("does not credit a compressive mean: the amplitude alone is judged", () => {
    const use = useOf(data, su, { marin })
    const tension = dutyFactor(use, 100, [{ scale: 1, ratio: 0, cycles: 1e6 }])
    const compression = dutyFactor(use, -100, [{ scale: 1, ratio: 0, cycles: 1e6 }])
    expect(compression).toBeCloseTo(se / 50, 4)
    expect(compression).toBeGreaterThan(tension)
  })

  it("lets a handbook fit carry its own mean stress: the study's model is ignored", () => {
    const curve = materialLibrary["al-6061-t6"].fatigue
    if (curve === undefined) throw new Error("6061-T6 has a curve")
    const u = materialLibrary["al-6061-t6"].ultimate
    const goodman = useOf(curve, u, { meanStress: "goodman" })
    const gerber = useOf(curve, u, { meanStress: "gerber" })
    expect(goodman.ownMeanStress).toBe(true)
    expect(goodman.life(60, 60)).toEqual(gerber.life(60, 60))
    expect(goodman.meanStressWords).toContain("does not apply")
  })
})

describe("Miner's rule (Shigley Example 6-17: S'e 50 kpsi, Su 100 kpsi, f 0.9)", () => {
  // 20 % of cycles at 70 kpsi, 50 % at 55 kpsi, 30 % at 40 kpsi (below the endurance limit).
  const use = useOf(endurance(50, 0.9), ksi(100))
  const unit = ksi(1)

  it("sums the damage of each block, the one below the limit adding none", () => {
    const total = 1e5
    const duty = [
      { scale: 70, ratio: -1, cycles: 0.2 * total },
      { scale: 55, ratio: -1, cycles: 0.5 * total },
      { scale: 40, ratio: -1, cycles: 0.3 * total },
    ]
    const n1 = shigleyLife(ksi(70), ksi(100), ksi(50), 0.9)
    const n2 = shigleyLife(ksi(55), ksi(100), ksi(50), 0.9)
    const e = evaluateFatigue(use, Float64Array.of(unit), [0], { blocks: duty, required: total })
    expect(e?.damage).toBeCloseTo((0.2 * total) / n1 + (0.5 * total) / n2, 6)
    // Cycles to failure of the mix: 1 / Σ(share / N), about 83,500 (the book, rounding, 84,700).
    expect(e?.life.kind === "life" ? e.life.cycles : null).toBeCloseTo(
      1 / (0.2 / n1 + 0.5 / n2),
      -1,
    )
    expect(e?.blocks[2]?.damage).toBe(0)
  })
})

describe("data limits", () => {
  it("never reads a fit past its cycles: beyond its last count, or short of its first", () => {
    const basquin = useOf(
      {
        curve: {
          kind: "basquin",
          coefficient: mpa(1000),
          exponent: -0.1,
          from: 1e3,
          to: 1e6,
          test: "axial",
        },
        conditions: "",
      },
      600,
    )
    expect(basquin.life(1000 * 1e7 ** -0.1, 0)).toEqual({ kind: "beyond", cycles: 1e6 })
    expect(basquin.life(1000 * 1e2 ** -0.1, 0)).toEqual({ kind: "short", cycles: 1e3 })
    expect(lifeOf(basquin, 1000 * 1e5 ** -0.1)).toBeCloseTo(1e5, -2)
  })

  it("caps a points curve below its lowest stress and interpolates between points", () => {
    const points = useOf(
      {
        curve: {
          kind: "points",
          points: [
            { cycles: 1e3, amplitude: mpa(500) },
            { cycles: 1e6, amplitude: mpa(250) },
          ],
          test: "axial",
        },
        conditions: "",
      },
      600,
    )
    expect(points.life(200, 0)).toEqual({ kind: "beyond", cycles: 1e6 })
    // Halfway in log stress is halfway in log cycles.
    expect(lifeOf(points, Math.sqrt(500 * 250))).toBeCloseTo(Math.sqrt(1e3 * 1e6), -1)
  })

  it("reads a handbook fit only over the cycles its figure's data cover", () => {
    // Ti-6Al-4V, MIL-HDBK-5J Figure 5.4.1.1.8(a): the Sm = 0 curve runs from 10⁴ to 4 × 10⁶.
    const ti = materialLibrary["ti-6al-4v"].fatigue
    if (ti === undefined) throw new Error("Ti-6Al-4V has a curve")
    const use = useOf(ti, materialLibrary["ti-6al-4v"].ultimate)
    expect(use.range).toEqual({ from: 1e4, to: 4e6 })
    expect(use.life(1, 0)).toEqual({ kind: "beyond", cycles: 4e6 })
    expect(use.life(ksi(120), 0)).toEqual({ kind: "short", cycles: 1e4 })
    expect(use.handbook).toBe(true)
  })
})

describe("the governing spot", () => {
  it("is read only among the nodes given: a singular peak left out never sets the life", () => {
    const use = useOf(endurance(45, 0.86), ksi(90))
    // Node 0 is a singular corner (excluded), node 1 the trusted peak.
    const peak = Float64Array.of(ksi(80), ksi(48), ksi(20))
    const e = evaluateFatigue(use, peak, [1, 2], {
      blocks: [{ scale: 1, ratio: -1, cycles: 1e5 }],
      required: 1e5,
    })
    expect(e?.node).toBe(1)
    expect(e?.life.kind === "life" ? e.life.cycles : null).toBeCloseTo(
      shigleyLife(ksi(48), ksi(90), ksi(45), 0.86),
      -1,
    )
  })

  it("signs von Mises by the principal stress of largest magnitude", () => {
    const vm = Float64Array.of(100, 100)
    const principal = Float64Array.of(100, 0, 0, 0, 0, -100.5)
    expect(Array.from(signedEquivalent("signedVonMises", vm, principal))).toEqual([100, -100])
    expect(Array.from(signedEquivalent("maxPrincipal", vm, principal))).toEqual([100, -100.5])
  })
})

describe("the verdict", () => {
  const base = {
    blocks: 0,
    damage: 0.8,
    target: 1,
    targetSet: false,
    requiredBeyondData: false,
    place: "the fillet",
    firstCycleFactor: 3,
    motion: { kind: "small", share: 0.01 } as const,
  }

  it("says the life, the cycles required and the safety factor", () => {
    const v = fatigueVerdictOf({
      ...base,
      life: { kind: "life", cycles: 1.24e6, capped: false },
      required: 1e6,
      safetyFactor: 1.08,
    })
    expect(v.outcome).toBe("holds")
    expect(v.headline).toBe(
      "Holds: lasts about 1.2 million cycles at the fillet (1 million cycles required), fatigue safety factor 1.08.",
    )
  })

  it("passes no part its analysis cannot follow, and still fails one that falls short", () => {
    const life = { kind: "life", cycles: 1.24e6, capped: false } as const
    const far = { ...base, life, required: 1e6, motion: { kind: "small", share: 0.12 } } as const
    expect(fatigueVerdictOf({ ...far, safetyFactor: 1.08 })).toMatchObject({
      outcome: "unchecked",
      pass: null,
      headline:
        "No verdict: the part moves 12 % of its size, further than a linear analysis can follow.",
    })
    expect(fatigueVerdictOf({ ...far, safetyFactor: 0.87 }).outcome).toBe("fails")
  })

  it("fails short of the required life and says how much to cut the stress", () => {
    const v = fatigueVerdictOf({
      ...base,
      life: { kind: "life", cycles: 4.2e5, capped: false },
      required: 1e6,
      safetyFactor: 0.87,
    })
    expect(v.outcome).toBe("fails")
    expect(v.headline).toContain("Cut the peak stress there by 13%")
  })

  it("leaves a life past the data unjudged, and asks for the cycles when none are set", () => {
    const beyond = fatigueVerdictOf({
      ...base,
      life: { kind: "beyond", cycles: 1e7 },
      required: 1e8,
      safetyFactor: null,
      requiredBeyondData: true,
    })
    expect(beyond.outcome).toBe("unchecked")
    expect(beyond.headline).toContain("cannot judge 100 million cycles required")
    const none = fatigueVerdictOf({
      ...base,
      life: { kind: "life", cycles: 2e6, capped: false },
      required: null,
      safetyFactor: null,
    })
    expect(none.outcome).toBe("unchecked")
    expect(none.fix).toEqual({ cmd: "study.set", minLife: "1e6" })
  })

  it("fails a part that yields on the first cycle, where stress-life does not apply", () => {
    const v = fatigueVerdictOf({
      ...base,
      life: { kind: "life", cycles: 5e3, capped: false },
      required: 1e6,
      safetyFactor: 0.4,
      firstCycleFactor: 0.9,
    })
    expect(v.outcome).toBe("fails")
    expect(v.headline).toContain("yields on the first cycle")
  })
})

// 4130's fit (MIL-HDBK-5J Figure 2.3.1.2.8(a)) was made from R = −0.60 to +0.02 only.
const fatigueStudy = (cycle: unknown) =>
  apply(apply(bracketStudy(), { cmd: "material.assign", material: "steel-4130-n" }).study, {
    cmd: "study.set",
    analysis: { type: "fatigue", cycle },
    minLife: "1e5",
  }).study

describe("a handbook fit's stress ratios", () => {
  it("refuses a cycle outside them before the run, naming the ratios the data cover", () => {
    const problem = checkStudy(fatigueStudy({ kind: "reversed" })).find(
      (p) => p.code === "NoFatigueData",
    )
    expect(problem?.severity).toBe("error")
    expect(problem?.message).toContain("stress ratios −0.6 to 0.02")
  })

  it("takes a cycle within them", () => {
    const codes = checkStudy(fatigueStudy({ kind: "zeroBased" })).map((p) => p.code)
    expect(codes).not.toContain("NoFatigueData")
  })
})
