import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Dimension,
  type LoadpathError,
  DIMENSION_NAMES,
  LoadAddSchema,
  parseForceOrMass,
  parseQuantity,
  parseQuantityField,
  unitsOf,
} from "../src"
import { Schema } from "effect"

/*
 * Arithmetic in a quantity: engineers split totals ("1200 N / 4", "2 kN + 300 N"). One small
 * grammar in contracts, so the app's fields, the CLI and MCP accept the same text. The command
 * keeps the result, so history reads "300 N", never the sum.
 */

const ok = <A>(r: Result.Result<A, LoadpathError>): A => {
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success
}
const failure = <A>(r: Result.Result<A, LoadpathError>): LoadpathError => {
  if (Result.isSuccess(r)) throw new Error("expected failure")
  return r.failure
}

describe("a quantity can be a sum, product or quotient", () => {
  it.each<[string, Dimension, number, string]>([
    ["1200 N / 4", "force", 300, "300 N"],
    ["1200 N/4", "force", 300, "300 N"],
    ["2 kN + 300 N", "force", 2300, "2.3 kN"],
    ["300 N + 2 kN", "force", 2300, "2300 N"],
    ["3 * 25.4 mm", "length", 76.2, "76.2 mm"],
    ["25.4 mm * 3", "length", 76.2, "76.2 mm"],
    ["(1 kN + 200 N) / 2", "force", 600, "0.6 kN"],
    ["10 mm - 2 * 3 mm", "length", 4, "4 mm"],
    ["2 * (3 mm + 1 mm)", "length", 8, "8 mm"],
    ["-(2 MPa - 5 MPa)", "pressure", 3, "3 MPa"],
    ["1 in + 0.5 in", "length", 38.1, "1.5 in"],
    ["9.81 m/s^2 * 2", "acceleration", 19620, "19.62 m/s^2"],
    ["1000 N / 3", "force", 1000 / 3, "333.333333333 N"],
  ])("%s is %s", (text, dimension, internal, shown) => {
    const q = ok(parseQuantity(text, dimension))
    expect(q.value).toBeCloseTo(internal, 9)
    expect(q.text).toBe(shown)
  })

  it("adds masses and forces only to their own kind where both are taken", () => {
    const w = ok(parseForceOrMass("2 kg + 3 kg"))
    expect(w.mass).toBeCloseTo(0.005, 12)
    expect(w.text).toBe("5 kg")
    expect(failure(parseForceOrMass("5 kg + 10 N"))._tag).toBe("UnitWrongDimension")
  })

  it("keeps the result, not the sum, in the command, so history reads the value", () => {
    const decoded = Schema.decodeUnknownSync(LoadAddSchema)({
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "2 kN + 300 N",
      direction: "-Z",
    })
    expect(Schema.encodeSync(LoadAddSchema)(decoded)).toMatchObject({ value: "2.3 kN" })
  })

  it("checks the sign of the result", () => {
    expect(failure(parseQuantity("100 N - 300 N", "force", "positive"))._tag).toBe(
      "QuantityOutOfRange",
    )
    expect(failure(parseQuantity("2 MPa - 2 MPa", "pressure", "nonzero"))._tag).toBe(
      "QuantityOutOfRange",
    )
  })
})

describe("an expression that cannot be worked out is refused in plain words", () => {
  it("refuses dividing by zero", () => {
    const e = failure(parseQuantity("1200 N / 0", "force"))
    expect(e._tag).toBe("QuantityInvalid")
    expect(e.message).toContain("divides by zero")
  })

  it("names the term of the wrong dimension, and what is needed", () => {
    const e = failure(parseQuantity("2 kN + 3 mm", "force"))
    expect(e._tag).toBe("UnitWrongDimension")
    expect(e.message).toBe('"3 mm" in "2 kN + 3 mm" is a length, but a force is expected here.')
    expect(e.fix).toContain("kN")
    const field = parseQuantityField("2 kN + 3 mm", "force", "positive")
    expect(Result.isFailure(field) && field.failure.problem).toMatchObject({
      kind: "wrong-quantity",
      number: "3",
      unit: "mm",
      within: "2 kN + 3 mm",
    })
  })

  it("refuses a sum with a bare number, and quantities multiplied together", () => {
    expect(failure(parseQuantity("500 + 20 N", "force"))._tag).toBe("UnitMissing")
    expect(failure(parseQuantity("2 N * 3 N", "force"))._tag).toBe("QuantityInvalid")
    expect(failure(parseQuantity("4 / 2 N", "force"))._tag).toBe("QuantityInvalid")
  })

  it("refuses a result with no unit", () => {
    expect(failure(parseQuantity("1200 / 4", "force"))._tag).toBe("UnitMissing")
  })

  it("says what is wrong with broken syntax", () => {
    expect(failure(parseQuantity("(1 kN + 200 N", "force")).message).toContain("closing bracket")
    expect(failure(parseQuantity("1 kN +", "force")).message).toContain("after +")
    expect(failure(parseQuantity("1 kN ** 2", "force"))._tag).toBe("QuantityInvalid")
  })

  it("never evaluates code", () => {
    for (const text of ["process.exit(1)", "1 N + alert(1)", "(() => 1)()", "1 N; 2 N"])
      expect(Result.isFailure(parseQuantity(text, "force")), text).toBe(true)
  })

  it("takes no arithmetic on temperatures, whose units have different zeros", () => {
    expect(Result.isFailure(parseQuantity("20 °C + 5 K", "temperature"))).toBe(true)
  })
})

/** A small deterministic generator, so the property runs the same every time. */
function* numbers(seed: number, count: number): Generator<string> {
  let s = seed
  const next = () => {
    s = (s * 1103515245 + 12345) % 2 ** 31
    return s / 2 ** 31
  }
  for (let i = 0; i < count; i++) {
    const magnitude = 10 ** Math.floor(next() * 8 - 3)
    const n = Number((next() * magnitude).toPrecision(1 + Math.floor(next() * 6)))
    const sign = next() < 0.2 ? "-" : ""
    yield next() < 0.1 ? `${sign}${n.toExponential()}` : `${sign}${n}`
  }
}

describe("a plain quantity parses as it did before arithmetic", () => {
  it("keeps the text as written and the value as number times unit", () => {
    for (const dimension of DIMENSION_NAMES) {
      const reference = unitsOf(dimension)[0] ?? ""
      const one = ok(parseQuantity(`1 ${reference}`, dimension)).value
      for (const unit of unitsOf(dimension))
        for (const n of numbers(unit.length * 7919 + dimension.length, 12)) {
          const text = `${n} ${unit}`
          const parsed = ok(parseQuantity(text, dimension))
          expect(parsed.text, text).toBe(text)
          const zero = ok(parseQuantity(`0 ${unit}`, dimension)).value
          const per = ok(parseQuantity(`1 ${unit}`, dimension)).value - zero
          expect(parsed.value, text).toBeCloseTo(Number(n) * per + zero, 6)
          expect(Number.isFinite(one)).toBe(true)
        }
    }
  })
})
