import { describe, expect, it } from "vitest"
import {
  BOLT_GRADE,
  BOLT_GRADES,
  BOLT_SIZE,
  BOLT_SIZES,
  proofLoad,
  proofLoadWords,
  sizesForHole,
  stressAreaOf,
} from "../src/bolts"
import { decodeCommand } from "../src/catalog"
import { Result } from "effect"

/*
 * The bolt tables (assemblies spec 08): a connector's numbers depend on them, so every row names
 * its standard, and the stress areas agree with ISO 898-1's own formula.
 */

/** Half a unit in the last digit printed, at three significant figures as ISO 898-1 prints A_s. */
const halfLastDigit = (x: number): number => 0.5 * 10 ** (Math.floor(Math.log10(x)) - 2)

describe("the bolt tables", () => {
  it("say where every row comes from", () => {
    for (const s of BOLT_SIZES) expect(BOLT_SIZE[s].source).toMatch(/ISO 898-1/)
    for (const g of BOLT_GRADES)
      for (const d of [3, 16, 20, 24]) expect(BOLT_GRADE[g].at(d).source).toMatch(/ISO \d+-1/)
  })

  it("tabulate the stress area ISO 898-1's formula gives, to the digit it prints", () => {
    for (const s of BOLT_SIZES) {
      const { d, pitch, stressArea } = BOLT_SIZE[s]
      expect(Math.abs(stressAreaOf(d, pitch) - stressArea)).toBeLessThanOrEqual(
        halfLastDigit(stressArea) + 1e-9,
      )
    }
  })

  it("keep clearance holes larger than the bolt and in order fine, medium, coarse", () => {
    for (const s of BOLT_SIZES) {
      const { d, clearance } = BOLT_SIZE[s]
      expect(d).toBeLessThan(clearance.fine)
      expect(clearance.fine).toBeLessThan(clearance.medium)
      expect(clearance.medium).toBeLessThan(clearance.coarse)
    }
  })

  it("offer the sizes a hole clears, largest first, and none for a hole that needs a washer", () => {
    expect(sizesForHole(9)).toEqual(["M8"])
    expect(sizesForHole(10)).toEqual(["M8"])
    expect(sizesForHole(6.6)).toEqual(["M6"])
    expect(sizesForHole(30)).toEqual([])
  })

  it("change class 8.8's proof stress above 16 mm, as ISO 898-1 does", () => {
    expect(BOLT_GRADE["8.8"].at(16).limit).toBe(580)
    expect(BOLT_GRADE["8.8"].at(20).limit).toBe(600)
  })
})

const bolt = (preload: string, size = "M6", grade?: string) =>
  decodeCommand({
    cmd: "connector.add",
    kind: "bolt",
    through: "hole1",
    size,
    ...(grade === undefined ? {} : { grade }),
    preload,
  })

describe("a bolt's preload (assemblies spec 09)", () => {
  it("is a force at most the size and class's proof load: A_s times the proof stress", () => {
    expect(proofLoad("M6", "8.8")).toBeCloseTo(20.1 * 580, 6)
    expect(proofLoad("M20", "8.8")).toBeCloseTo(245 * 600, 6)
    expect(Result.isSuccess(bolt("11 kN"))).toBe(true)
  })

  it("is refused above the proof load, saying the bound in words", () => {
    const r = bolt("16 kN")
    expect(Result.isFailure(r) && r.failure.message).toMatch(
      /16 kN is above the M6 8\.8 proof load of 11\.7 kN/,
    )
    expect(Result.isSuccess(bolt("16 kN", "M6", "12.9"))).toBe(true)
  })

  it("names A2-70's bound as the load at its 0.2% stress, which ISO 3506-1 gives instead", () => {
    expect(proofLoadWords("M8", "A2-70")).toBe("the M8 A2-70 load at its 0.2% stress of 16.5 kN")
  })
})
