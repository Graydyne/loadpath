import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  SelectorSchema,
  decodeCommand,
  decodeOrError,
  formatFaceExpression,
  formatSelector,
  parseFaceExpression,
} from "../src"

/*
 * The CadQuery-style alias of a query: what parses into which expression, what is refused at
 * parse time (each error names the construct and says what to write instead), and the canonical
 * text a saved study keeps.
 */

const parsed = (src: string) => {
  const r = parseFaceExpression(src)
  if (Result.isFailure(r)) throw new Error(`${src}: ${r.failure.message}`)
  return r.success
}

const refused = (src: string) => {
  const r = parseFaceExpression(src)
  if (Result.isSuccess(r)) throw new Error(`${src} parsed as ${JSON.stringify(r.success)}`)
  expect(r.failure._tag).toBe("SelectorInvalid")
  return r.failure
}

describe("parseFaceExpression: supported grammar", () => {
  it.each([
    [">Z", { op: "max", axis: "Z", index: null }],
    ["<X", { op: "min", axis: "X", index: null }],
    [">Z[-2]", { op: "max", axis: "Z", index: -2 }],
    ["<Y[ 0 ]", { op: "min", axis: "Y", index: 0 }],
    ["+Z", { op: "facing", axis: "Z", sign: "+" }],
    ["-Y", { op: "facing", axis: "Y", sign: "-" }],
    ["Z", { op: "facing", axis: "Z", sign: "+" }],
    ["|Z", { op: "parallel", axis: "Z" }],
    ["#x", { op: "perpendicular", axis: "X" }],
    ["%CYLINDER", { op: "type", kind: "cylinder" }],
    ["%Plane", { op: "type", kind: "plane" }],
    ["not %PLANE", { op: "not", operand: { op: "type", kind: "plane" } }],
  ])("%s", (src, expected) => {
    expect(parsed(src)).toEqual(expected)
  })

  it("gives and precedence over or, and flattens chains", () => {
    expect(parsed("%PLANE and +Z or %CYLINDER and |Z and >X")).toEqual({
      op: "or",
      operands: [
        {
          op: "and",
          operands: [
            { op: "type", kind: "plane" },
            { op: "facing", axis: "Z", sign: "+" },
          ],
        },
        {
          op: "and",
          operands: [
            { op: "type", kind: "cylinder" },
            { op: "parallel", axis: "Z" },
            { op: "max", axis: "X", index: null },
          ],
        },
      ],
    })
  })

  it("honours parentheses and a trailing not", () => {
    expect(formatFaceExpression(parsed("(>X or <X) and %PLANE"))).toBe("(>X or <X) and %PLANE")
    expect(formatFaceExpression(parsed("%PLANE and not >Z"))).toBe("%PLANE and not >Z")
    expect(formatFaceExpression(parsed("(not >Z) and %PLANE"))).toBe("(not >Z) and %PLANE")
    expect(formatFaceExpression(parsed("not (>Z or <Z)"))).toBe("not (>Z or <Z)")
  })

  it.each([
    "%CYLINDER and |Z",
    ">Z[-2]",
    "(>X or <X) and %PLANE",
    "(not |Z) and %PLANE",
    "not (not %PLANE)",
    "%PLANE and (+Z or -Z) and not >Z[0]",
  ])("formats %s canonically and parses it back to the same expression", (src) => {
    const expr = parsed(src)
    expect(parsed(formatFaceExpression(expr))).toEqual(expr)
  })
})

describe("parseFaceExpression: refused at parse time with the equivalent", () => {
  it.each([
    [">>Z[-2]", /centre-ordering/, />Z/],
    ["<<Y", /centre-ordering/, /<Y/],
    [">(1,0,1)", /vector direction/, /"normal": \[1, 1, 0\]/],
    ["|XY", /diagonal direction/, /"\|X" or "\|Y"/],
    ["top", /named view.*">Y".*along Y, not Z/, /">Z".*"face\.top"/],
    ["front", /named view.*">Z"/, /">Z"/],
    ["%CIRCLE", /edge type/, /%CYLINDER/],
    ["%LINE", /edge type/, /%PLANE/],
    ["%REVOLUTION", /does not distinguish/, /%BSPLINE/],
    ["%HOLE", /not a surface type/, /"kind": "hole"/],
    ["%CYLNDER", /did you mean "%CYLINDER"/, /%PLANE/],
    ["|Z exc >Z", /"exc".*not supported/, /A and not B/],
    ["|Z except >Z", /"except"/, /and not/],
    ["|Z[0]", /index only follows ">" or "<"/, />Z\[n\]/],
    [">Z[1.5]", /invalid index/, />Z\[-2\]/],
    ["not >X and #Z", /ambiguous: CadQuery reads it as "not \(>X and #Z\)"/, /"\(not >X\) and #Z"/],
    ["(not >X[0] and #Z) or >Y", /ambiguous/, /"not \(>X\[0\] and #Z\)"/],
    ["hole1 and >Z", /"hole1" is not part of the selector grammar/, /"target": "hole1"/],
    ["", /empty/, />Z/],
    ["(>Z and %PLANE", /unclosed parenthesis/, /\)/],
    [">Z and", /ends where a selector should follow/, /and/],
    [">Z %PLANE", /Unexpected "%PLANE"/, /"and" or "or"/],
    [">", /must be followed by an axis/, />Z/],
    [">W", /must be followed by an axis.*"W"/, />Z/],
  ])("%s", (src, message, fix) => {
    const error = refused(src)
    expect(error.message).toMatch(message)
    expect(error.fix).toMatch(fix)
  })
})

const decode = (json: unknown) =>
  decodeOrError(SelectorSchema, json, { what: "selector", code: "SelectorInvalid" })

describe("the {query} selector accepts the string alias", () => {
  it("decodes to the expression and encodes back to the canonical string", () => {
    const r = decode({ query: "%cylinder AND |z" })
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    expect(r.success).toEqual({
      by: "query",
      query: {
        op: "and",
        operands: [
          { op: "type", kind: "cylinder" },
          { op: "parallel", axis: "Z" },
        ],
      },
    })
    expect(formatSelector(r.success)).toBe('"%CYLINDER and |Z"')
    expect(Schema.encodeSync(SelectorSchema)(r.success)).toEqual({ query: "%CYLINDER and |Z" })
  })

  it("surfaces the parse error, not a generic type mismatch", () => {
    const r = decode({ query: ">>Z" })
    expect(Result.isFailure(r) && r.failure.message).toMatch(/centre-ordering/)
    expect(Result.isFailure(r) && r.failure.fix).toMatch(/">Z"/)
  })

  it("points a bare CadQuery string at the query form", () => {
    const r = decode(">Z[-2]")
    expect(Result.isFailure(r) && r.failure.fix).toContain('{"query": ">Z[-2]"}')
  })

  it("works in geometry.query's top-level shorthand", () => {
    const r = decodeCommand({ cmd: "geometry.query", query: ">Z[-2]" })
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    expect(r.success).toEqual({
      cmd: "geometry.query",
      target: { by: "query", query: { op: "max", axis: "Z", index: -2 } },
    })
  })
})
