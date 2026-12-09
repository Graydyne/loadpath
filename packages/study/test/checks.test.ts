import { MATERIAL_IDS, commandNumber, materialLibrary } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  attachGeometry,
  checkStudy,
  emptyStudy,
  hasErrors,
  parseStudy,
  serializeStudy,
} from "../src"
import { bracket, bracketWithLooseBlock } from "./fixtures"
import { applyAll, bracketStudy, withGeometry } from "./helpers"

const codes = (study: Parameters<typeof checkStudy>[0]) => checkStudy(study).map((p) => p.code)

const withBasics = (commands: readonly unknown[], index = bracket()) =>
  applyAll(withGeometry(index), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    ...commands,
  ])

describe("checkStudy", () => {
  it("reports every missing piece of an empty study, each with a fix", () => {
    const problems = checkStudy(emptyStudy)
    expect(problems.map((p) => p.code)).toEqual([
      "NoGeometry",
      "NoMaterial",
      "NoSupports",
      "NoLoads",
    ])
    expect(problems.every((p) => p.severity === "error" && p.fix.length > 0)).toBe(true)
    expect(hasErrors(problems)).toBe(true)
  })

  it("passes a complete bracket study", () => {
    expect(checkStudy(bracketStudy())).toEqual([])
  })

  it("ignores suppressed supports", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "item.suppress", id: "support-1", suppressed: true },
    ])
    expect(codes(study)).toEqual(["NoSupports"])
  })

  it("flags a single sliding support: the part can slide in-plane and spin", () => {
    const problems = checkStudy(
      withBasics([{ cmd: "support.add", kind: "sliding", target: "face.bottom" }]),
    )
    const under = problems.find((p) => p.code === "UnderConstrained")
    expect(under?.message).toContain("3 rigid-body motions")
    expect(under?.message).toContain("slide along")
    expect(under?.message).toContain("rotate about an axis along Z")
    expect(under?.items).toEqual(["support-1"])
  })

  it("flags one pinned hole: free to rotate about the hole axis", () => {
    const under = checkStudy(
      withBasics([{ cmd: "support.add", kind: "pinned", target: "hole1" }]),
    ).find((p) => p.code === "UnderConstrained")
    expect(under?.message).toContain("1 rigid-body motion free")
    expect(under?.message).toMatch(/rotate about an axis along Z through \(35, 12, [\d.]+\) mm/)
  })

  it("carries each free motion's direction and axis point, so a picture can show it", () => {
    const under = checkStudy(
      withBasics([{ cmd: "support.add", kind: "pinned", target: "hole1" }]),
    ).find((p) => p.code === "UnderConstrained")
    const [turn] = under?.motions ?? []
    expect(turn).toMatchObject({ kind: "turn", axis: "Z" })
    if (turn?.kind !== "turn") throw new Error("one pinned hole leaves a turn free")
    expect(Math.abs(turn.vector[2])).toBeCloseTo(1)
    expect(turn.through[0]).toBeCloseTo(35)
    expect(turn.through[1]).toBeCloseTo(12)
    const slides = checkStudy(
      withBasics([{ cmd: "support.add", kind: "sliding", target: "face.bottom" }]),
    )
      .find((p) => p.code === "UnderConstrained")
      ?.motions?.filter((m) => m.kind === "slide")
    expect(slides?.length).toBe(2)
    for (const m of slides ?? []) expect(m.vector[2]).toBeCloseTo(0)
  })

  it("accepts two pinned, non-coaxial holes", () => {
    expect(
      codes(
        withBasics([{ cmd: "support.add", kind: "pinned", target: { query: { kind: "hole" } } }]),
      ),
    ).toEqual([])
  })

  it("accepts sliding supports on three orthogonal faces (symmetry style)", () => {
    const study = withBasics([
      { cmd: "support.add", kind: "sliding", target: "face.bottom" },
      { cmd: "support.add", kind: "sliding", target: "face.-X" },
      { cmd: "support.add", kind: "sliding", target: "face.-Y" },
    ])
    expect(codes(study)).toEqual([])
  })

  it("flags a body with no support path", () => {
    const study = withBasics(
      [{ cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } }],
      bracketWithLooseBlock(),
    )
    const free = checkStudy(study).filter((p) => p.code === "FreeBody")
    expect(free).toHaveLength(1)
    expect(free[0]?.message).toContain("The smaller body (6 faces)")
    expect(free[0]?.faces).toEqual(["c1", "c2", "c3", "c4", "c5", "c6"])
    expect(free[0]?.fix).toContain('"c1"')
  })

  it("lets a frequency study leave a body free: its rigid modes are counted, not refused", () => {
    const study = applyAll(withGeometry(bracketWithLooseBlock()), [
      { cmd: "material.assign", material: "al-6061-t6" },
      // Holds the bracket and leaves the loose block free, which a static study refuses.
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } },
      { cmd: "study.set", analysis: { type: "modal" } },
    ])
    expect(codes(study)).not.toContain("FreeBody")
    expect(codes(study)).not.toContain("UnderConstrained")
    expect(codes(study)).not.toContain("NoSupports")
  })

  it("warns about pressures no material survives (unit slip)", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "pressure", target: "f3", value: "2 GPa" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p).toMatchObject({ severity: "warning", items: ["load-2"] })
    expect(p?.message).toContain("2 GPa")
  })

  it("warns about forces implying stress far beyond yield (N vs kN)", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "force", target: "face.top", value: "10000 kN", direction: "-Z" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p?.items).toEqual(["load-2"])
    expect(p?.message).toContain("over 100× the material's yield")
  })

  it("warns about absurd gravity", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "gravity", value: "9810 m/s^2", direction: "-Z" },
    ])
    expect(codes(study)).toContain("SuspiciousMagnitude")
  })

  it("warns when a load sits on a fixed face", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "force", target: "hole1", value: "10 N", direction: "+X" },
    ])
    const p = checkStudy(study).find((x) => x.code === "LoadOnSupportedFace")
    expect(p?.items).toEqual(["load-2", "support-1"])
    expect(p?.faces).toEqual(["f9", "f10"])
  })

  it("reports targets lost after a geometry change", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "pressure", target: "hole2", value: "1 MPa" },
    ])
    const changed = attachGeometry(study, bracket({ holes: [[35, 12]] })).study
    const p = checkStudy(changed).filter((x) => x.code === "SelectorUnresolved")
    expect(p.map((x) => x.items)).toContainEqual(["load-2"])
    expect(p.find((x) => x.items?.[0] === "load-2")?.severity).toBe("error")
  })

  it("asks to re-import a detached geometry", () => {
    const detached = {
      ...bracketStudy(),
      geometry: {
        status: "detached" as const,
        source: { kind: "step" as const, path: "bracket.step", sha256: "x", up: "+Z" as const },
      },
    }
    const p = checkStudy(detached)[0]
    expect(p?.code).toBe("NoGeometry")
    expect(p?.fix).toContain('"path":"bracket.step"')
  })
})

/** The bracket, held and loaded as in scenario 1, with a custom material. */
const withCustom = (custom: Record<string, unknown>, more: readonly unknown[] = []) =>
  applyAll(bracketStudy(), [{ cmd: "material.assign", custom }, ...more])

const materialProblems = (study: Parameters<typeof checkStudy>[0]) =>
  checkStudy(study).filter((p) => p.code === "SuspiciousMaterial")

const steel = { name: "Steel", E: "200 GPa", nu: 0.3, density: "7.85 g/cm^3" }

describe("unit and value sanity checks (spec 51)", () => {
  it("M4 and M6: Aluminium 6061-T6 at 68.9 MPa offers the library row first", () => {
    const problems = materialProblems(
      withCustom({
        name: "Aluminium 6061-T6",
        E: "68.9 MPa",
        nu: 0.33,
        density: "2.7 g/cm^3",
        yield: `${materialLibrary["al-6061-t6"].yield} MPa`,
      }),
    )
    expect(problems.map((p) => p.severity)).toEqual(["warning", "warning"])
    const [row, ratio] = problems
    expect(row?.message).toContain("E is 68.9 MPa. The library's Aluminium 6061-T6 has 68.26 GPa")
    expect(row?.message).toContain("1,000 times more. Use the library material, or enter 68.9 GPa.")
    expect(row?.command).toEqual({ cmd: "material.assign", material: "al-6061-t6" })
    expect(ratio?.message).toContain("the part would stretch 350 % before yielding, as rubber does")
    expect(ratio?.command).toMatchObject({ cmd: "material.assign", custom: { E: "68.9 GPa" } })
    expect(hasErrors(checkStudy(withCustom({ ...steel, E: "68.9 MPa" })))).toBe(false)
  })

  it("M5: steel at 29000 MPa names ksi, the one slip that fits steel", () => {
    const [p] = materialProblems(withCustom({ ...steel, E: "29000 MPa" }))
    expect(p?.message).toContain("outside the 180 to 215 GPa of steel")
    expect(p?.message).toContain("29,000 MPa looks like 29,000 ksi (199.9 GPa).")
    expect(p?.command).toMatchObject({ custom: { E: "29000 ksi" } })
  })

  it("M8 only for a rubber-like custom material", () => {
    const problems = materialProblems(
      withCustom({ name: "Rubber", E: "2 MPa", nu: 0.495, density: "1.1 g/cm^3" }),
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]?.message).toContain("Poisson's ratio 0.495 is nearly incompressible")
    expect(problems[0]?.command).toBeUndefined()
  })

  it("M9: Steel 1020 with nu 0.03 offers 0.3", () => {
    const [p] = materialProblems(withCustom({ ...steel, name: "Steel 1020", nu: 0.03 }))
    expect(p?.message).toContain("0.03 looks like 0.3 mistyped")
    expect(p?.command).toMatchObject({ custom: { nu: 0.3 } })
  })

  it("M7 and M10: a yield 1000 times too small, a modulus softer than rubber", () => {
    const [low] = materialProblems(withCustom({ ...steel, name: "Widget", yield: "0.25 MPa" }))
    expect(low?.message).toContain("earlier than any metal or plastic")
    expect(low?.command).toMatchObject({ custom: { yield: "0.25 GPa" } })
    const [soft] = materialProblems(withCustom({ ...steel, name: "Widget", E: "0.5 MPa" }))
    expect(soft?.message).toContain("E is 0.5 MPa, softer than rubber.")
  })

  it("S1: a saved material no solid can have still opens, and blocks Run with the fix", () => {
    const file: unknown = JSON.parse(serializeStudy(bracketStudy()))
    const text = JSON.stringify({
      ...(typeof file === "object" ? file : {}),
      materials: {
        default: { cmd: "material.assign", custom: { ...steel, density: "7850 g/cm^3" } },
        bodies: [],
      },
    })
    const study = Result.getOrThrow(parseStudy(text))
    const problems = materialProblems(study)
    expect(problems).toHaveLength(1)
    expect(problems[0]?.severity).toBe("error")
    expect(problems[0]?.message).toContain("No solid is denser than about 23 g/cm³")
    expect(problems[0]?.command).toMatchObject({ custom: { density: "7850 kg/m^3" } })
    expect(hasErrors(checkStudy(study))).toBe(true)
  })

  it("L2 names the 1000 factor and offers the thousandth", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "force", target: "face.top", value: "10000 kN", direction: "-Z" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p?.message).toContain("10,000 kN looks like 10,000 N (10 kN).")
    expect(p?.command).toEqual({ cmd: "item.update", id: "load-2", patch: { value: "10000 N" } })
  })

  it("L3: without a yield, a force over E / 100 on its area is flagged", () => {
    const structural = { name: "Structural steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" }
    const study = withCustom(structural, [
      { cmd: "load.add", kind: "force", target: "face.top", value: "100000 kN", direction: "-Z" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p?.message).toContain("with no yield strength to compare")
    expect(p?.items).toEqual(["load-2"])
  })

  it("L5: gravity of 9.81 mm/s² offers 9.81 m/s²", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "gravity", value: "9.81 mm/s^2", direction: "-Z" },
    ])
    const p = checkStudy(study).find((x) => x.code === "SuspiciousMagnitude")
    expect(p?.message).toContain("under a hundredth of standard gravity")
    expect(p?.command).toEqual({ cmd: "item.update", id: "load-2", patch: { value: "9.81 m/s^2" } })
  })

  it("raises none of these for every library material typed in as custom", () => {
    for (const id of MATERIAL_IDS) {
      const m = materialLibrary[id]
      const custom = {
        name: m.name,
        E: `${commandNumber(m.E, 6)} MPa`,
        nu: m.nu,
        density: `${commandNumber(m.density * 1e9, 6)} g/cm^3`,
        ...(m.yield === null ? {} : { yield: `${commandNumber(m.yield, 6)} MPa` }),
      }
      expect(materialProblems(withCustom(custom)), id).toEqual([])
    }
  })
})
