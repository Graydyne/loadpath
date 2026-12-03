import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type Measured, evaluate, parseAssertion } from "../src/assert.ts"

const ok = (text: string) => {
  const parsed = parseAssertion(text)
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
  return parsed.success
}

const amber: Measured = {
  status: "warning",
  badge: "amber",
  pass: true,
  sf: 2.5,
  disp: 0.4,
  vm: 110,
}

describe("--assert", () => {
  it("parses metrics with units into internal units", () => {
    expect(ok("disp<=0.02in")).toMatchObject({ metric: "disp", op: "<=", value: 0.508 })
    expect(ok("vm < 0.2 GPa")).toMatchObject({ metric: "vm", op: "<", value: 200 })
    expect(ok("sf>=2")).toMatchObject({ metric: "sf", value: 2 })
  })

  it("refuses a length without a unit and a stress given as a length", () => {
    expect(Result.isFailure(parseAssertion("disp<=0.5"))).toBe(true)
    expect(Result.isFailure(parseAssertion("vm<5mm"))).toBe(true)
    expect(Result.isFailure(parseAssertion("quality>=green"))).toBe(true)
  })

  it("evaluates against the summary and reports the measured value with its quality", () => {
    expect(evaluate(ok("sf>=2"), amber)).toEqual({
      assertion: "sf>=2",
      ok: true,
      actual: "2.5 (quality amber)",
    })
    expect(evaluate(ok("disp<=0.3mm"), amber).ok).toBe(false)
    expect(evaluate(ok("quality==green"), amber).ok).toBe(false)
    expect(evaluate(ok("pass"), amber).ok).toBe(true)
  })

  it("fails numeric checks on a refused run or an untrusted stress instead of passing silently", () => {
    const refused: Measured = { ...amber, status: "refused", sf: null, vm: null }
    expect(evaluate(ok("sf>=1"), refused)).toMatchObject({
      ok: false,
      actual: "run refused: no numbers",
    })
    expect(evaluate(ok("vm<1000MPa"), { ...amber, vm: null })).toMatchObject({
      ok: false,
      actual: "no trusted peak stress",
    })
  })
})
