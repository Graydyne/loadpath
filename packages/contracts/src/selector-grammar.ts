import { Result, Schema } from "effect"
import { type LoadpathError, loadpathError } from "./errors"
import type { FaceKind } from "./geometry"
import { hasKey, stringCodec } from "./schema-util"
import { closestMatches } from "./text"

/*
 * CadQuery's string selectors (cadquery/selectors.py, Apache-2.0) as an alias form of a query:
 * {"query": ">Z[-2]"}, {"query": "%CYLINDER and |Z"}. The string is parsed here, once, into a
 * FaceExpression; nothing past the boundary sees the text. Every construct CadQuery has that
 * Loadpath does not is refused at parse time, naming it and the equivalent to write instead.
 *
 * Supported:
 *   >Z <Z          faces whose centre is furthest along +Z / -Z (any surface type)
 *   >Z[n] <Z[n]    the n-th level of planar faces normal to Z, counted from -Z for ">" and from +Z
 *                  for "<" (CadQuery's order; negative n counts from the other end: >Z[-2])
 *   +Z -Z          planar faces whose outward normal points along +Z / -Z (also a bare "Z")
 *   |Z #Z          planar faces whose normal is parallel / perpendicular to Z; on cylinders and
 *                  cones the axis is tested instead (CadQuery skips curved faces here)
 *   %PLANE ...     surface type: PLANE, CYLINDER, CONE, SPHERE, TORUS, BSPLINE, OTHER
 *   and, or, not, parentheses
 */

const GRAMMAR_AXES = ["X", "Y", "Z"] as const
export type GrammarAxis = (typeof GRAMMAR_AXES)[number]
const isGrammarAxis = Schema.is(Schema.Literals(GRAMMAR_AXES))

/** A parsed CadQuery-style face selector. Encoded back to its canonical string. */
export type FaceExpression =
  | { readonly op: "max" | "min"; readonly axis: GrammarAxis; readonly index: number | null }
  | { readonly op: "facing"; readonly axis: GrammarAxis; readonly sign: "+" | "-" }
  | { readonly op: "parallel" | "perpendicular"; readonly axis: GrammarAxis }
  | { readonly op: "type"; readonly kind: FaceKind }
  | {
      readonly op: "and" | "or"
      readonly operands: readonly [FaceExpression, FaceExpression, ...FaceExpression[]]
    }
  | { readonly op: "not"; readonly operand: FaceExpression }

const SURFACE_TYPES: Readonly<Record<string, FaceKind>> = {
  PLANE: "plane",
  CYLINDER: "cylinder",
  CONE: "cone",
  SPHERE: "sphere",
  TORUS: "torus",
  BSPLINE: "bspline",
  OTHER: "other",
}
const EDGE_TYPES = ["LINE", "CIRCLE", "ELLIPSE", "HYPERBOLA", "PARABOLA"]
const FREEFORM_TYPES = ["BEZIER", "REVOLUTION", "EXTRUSION", "OFFSET"]

/** CadQuery's named views and the selector each one stands for (its "top" is +Y). */
const NAMED_VIEWS: Readonly<Record<string, string>> = {
  front: ">Z",
  back: "<Z",
  left: "<X",
  right: ">X",
  top: ">Y",
  bottom: "<Y",
}

const TYPE_LIST = Object.keys(SURFACE_TYPES)
  .map((t) => `%${t}`)
  .join(", ")

const invalid = (message: string, fix: string): LoadpathError =>
  loadpathError("SelectorInvalid", message, fix)

// ---------------------------------------------------------------------------------------------
// Lexer

type Token =
  | { readonly t: "(" | ")"; readonly at: number; readonly end: number }
  | { readonly t: "and" | "or" | "not"; readonly at: number; readonly end: number }
  | { readonly t: "atom"; readonly expr: FaceExpression; readonly at: number; readonly end: number }

const DIRECTION_RE = /^(XY|XZ|YZ|X|Y|Z)(?![A-Za-z])/i
const VECTOR_RE = /^\(\s*[-+]?[\d.]+\s*,/

/** Read the direction after an operator; diagonals and vectors are refused. */
const direction = (
  src: string,
  at: number,
  written: string,
): Result.Result<{ axis: GrammarAxis; end: number }, LoadpathError> => {
  const rest = src.slice(at)
  if (VECTOR_RE.test(rest)) {
    const close = rest.indexOf(")")
    const vector = close < 0 ? rest : rest.slice(0, close + 1)
    return Result.fail(
      invalid(
        `"${written}${vector}" uses a vector direction, which Loadpath's selector strings do not support.`,
        'Use an axis X, Y or Z, or a query object with a vector normal, e.g. {"query": {"kind": "plane", "normal": [1, 1, 0]}}.',
      ),
    )
  }
  const match = DIRECTION_RE.exec(rest)
  const word = match?.[1]
  if (word === undefined) {
    return Result.fail(
      invalid(
        `"${written}" must be followed by an axis X, Y or Z${rest === "" ? "" : `, got "${rest.split(/\s/)[0]}"`}.`,
        `Write e.g. "${written}Z".`,
      ),
    )
  }
  const axis = word.toUpperCase()
  if (axis.length === 2) {
    return Result.fail(
      invalid(
        `"${written}${axis}" uses a diagonal direction, which Loadpath's selector strings do not support.`,
        `Use one axis ("${written}${axis[0]}" or "${written}${axis[1]}"), combine two with "and"/"or", or give a query object a vector normal, e.g. {"query": {"normal": [1, 1, 0]}}.`,
      ),
    )
  }
  if (!isGrammarAxis(axis)) {
    return Result.fail(invalid(`"${written}${word}" is not an axis.`, `Write e.g. "${written}Z".`))
  }
  return Result.succeed({ axis, end: at + word.length })
}

/** An optional [n] after ">"/"<" (n may be negative). */
const index = (
  src: string,
  at: number,
  written: string,
): Result.Result<{ index: number | null; end: number }, LoadpathError> => {
  if (src[at] !== "[") return Result.succeed({ index: null, end: at })
  const match = /^\[\s*(-?\d+)\s*\]/.exec(src.slice(at))
  if (match?.[1] === undefined) {
    const close = src.indexOf("]", at)
    return Result.fail(
      invalid(
        `"${written}${src.slice(at, close < 0 ? undefined : close + 1)}" has an invalid index: it must be a whole number in brackets.`,
        `Write e.g. "${written}[-2]" for the second level from the far end, or "${written}[0]" for the first.`,
      ),
    )
  }
  return Result.succeed({ index: Number(match[1]), end: at + match[0].length })
}

const atom = (expr: FaceExpression, at: number, end: number): Result.Result<Token, LoadpathError> =>
  Result.succeed({ t: "atom", expr, at, end })

/** One token starting at `at` (not whitespace). */
const lexOne = (src: string, at: number): Result.Result<Token, LoadpathError> => {
  const c = src[at] ?? ""
  if (c === "(" || c === ")") return Result.succeed({ t: c, at, end: at + 1 })
  const two = src.slice(at, at + 2)
  if (two === ">>" || two === "<<") {
    const end = /^[^\s()]*/.exec(src.slice(at))?.[0] ?? two
    return Result.fail(
      invalid(
        `"${end}" is CadQuery's centre-ordering selector, which Loadpath does not support.`,
        `Use "${two[0]}${end.slice(2, 3) || "Z"}" for the faces furthest that way (any type), or "${two[0]}${end.slice(2)}" with an index for the n-th level of planar faces normal to that axis.`,
      ),
    )
  }
  if (c === ">" || c === "<") {
    return Result.flatMap(direction(src, at + 1, c), (d) =>
      Result.flatMap(index(src, d.end, `${c}${d.axis}`), (i) =>
        atom({ op: c === ">" ? "max" : "min", axis: d.axis, index: i.index }, at, i.end),
      ),
    )
  }
  if (c === "|" || c === "#" || c === "+" || c === "-") {
    return Result.flatMap(direction(src, at + 1, c), (d) => {
      if (src[d.end] === "[") {
        return Result.fail(
          invalid(
            `"${c}${d.axis}[…]": an index only follows ">" or "<".`,
            `Use ">${d.axis}[n]" or "<${d.axis}[n]" for the n-th level of planar faces normal to ${d.axis}.`,
          ),
        )
      }
      const expr: FaceExpression =
        c === "|"
          ? { op: "parallel", axis: d.axis }
          : c === "#"
            ? { op: "perpendicular", axis: d.axis }
            : { op: "facing", axis: d.axis, sign: c }
      return atom(expr, at, d.end)
    })
  }
  if (c === "%") {
    const word = /^[A-Za-z_]*/.exec(src.slice(at + 1))?.[0] ?? ""
    const type = word.toUpperCase()
    const kind = SURFACE_TYPES[type]
    if (kind !== undefined) return atom({ op: "type", kind }, at, at + 1 + word.length)
    if (EDGE_TYPES.includes(type)) {
      return Result.fail(
        invalid(
          `"%${type}" is an edge type; Loadpath selectors pick faces.`,
          `Use "%CYLINDER" for round faces (hole bores, bosses) or "%PLANE" for flat ones; for whole holes a query {"query": {"kind": "hole"}}.`,
        ),
      )
    }
    if (FREEFORM_TYPES.includes(type)) {
      return Result.fail(
        invalid(
          `"%${type}" is a surface type Loadpath does not distinguish.`,
          'Use "%BSPLINE" or "%OTHER", which hold every freeform face.',
        ),
      )
    }
    const near = closestMatches(type, Object.keys(SURFACE_TYPES), 1)[0]
    const holes = type === "HOLE" || type === "BOSS"
    return Result.fail(
      invalid(
        `"%${word}" is not a surface type${near === undefined || holes ? "" : `; did you mean "%${near}"?`}`,
        holes
          ? `Holes and bosses are features, not surface types: use {"query": {"kind": "${type.toLowerCase()}"}}, or "%CYLINDER and |Z" for round faces along Z.`
          : `Use one of ${TYPE_LIST}.`,
      ),
    )
  }
  const word = /^[A-Za-z][\w.]*/.exec(src.slice(at))?.[0]
  if (word !== undefined) {
    const lower = word.toLowerCase()
    const end = at + word.length
    if (lower === "and" || lower === "or" || lower === "not") {
      return Result.succeed({ t: lower, at, end })
    }
    if (lower === "exc" || lower === "except") {
      return Result.fail(
        invalid(
          `"${word}" (set difference) is not supported; Loadpath keeps one way to write it.`,
          'Write "A and not B", e.g. "%PLANE and not >Z".',
        ),
      )
    }
    const view = NAMED_VIEWS[lower]
    if (view !== undefined) {
      return Result.fail(
        invalid(
          `"${word}" is a CadQuery named view: there it means "${view}"${lower === "top" || lower === "bottom" ? ", along Y, not Z" : ""}.`,
          `Write "${view}" for what CadQuery means${lower === "top" ? ', ">Z" for the face highest in Z, or the name "face.top"' : lower === "bottom" ? ', "<Z" for the face lowest in Z, or the name "face.bottom"' : ""}.`,
        ),
      )
    }
    const bare = DIRECTION_RE.exec(word)
    if (bare?.[1] !== undefined && bare[1].length === word.length) {
      return Result.map(direction(src, at, "+"), (d) => ({
        t: "atom" as const,
        expr: { op: "facing" as const, axis: d.axis, sign: "+" as const },
        at,
        end: d.end,
      }))
    }
    return Result.fail(
      invalid(
        `"${word}" is not part of the selector grammar.`,
        `Combine ">Z", "<Z", ">Z[n]", "+Z", "-Z", "|Z", "#Z" and ${TYPE_LIST} with "and", "or", "not" and parentheses. A geometry name such as "${word}" is a selector of its own: "target": "${word}".`,
      ),
    )
  }
  return Result.fail(
    invalid(
      `Unexpected "${c}" at position ${at + 1}.`,
      'Selectors look like ">Z", "%CYLINDER and |Z" or "(>X or <X) and %PLANE".',
    ),
  )
}

const lex = (src: string): Result.Result<readonly Token[], LoadpathError> => {
  const tokens: Token[] = []
  let at = 0
  while (at < src.length) {
    if (/\s/.test(src[at] ?? "")) {
      at++
      continue
    }
    const token = lexOne(src, at)
    if (Result.isFailure(token)) return Result.fail(token.failure)
    tokens.push(token.success)
    at = token.success.end
  }
  return Result.succeed(tokens)
}

// ---------------------------------------------------------------------------------------------
// Parser: or < and < not < primary, as in CadQuery, except that "not" binds to one primary and
// "not A and B" (which CadQuery reads as "not (A and B)") is refused as ambiguous.

class Parser {
  private i = 0
  constructor(
    private readonly src: string,
    private readonly tokens: readonly Token[],
  ) {}

  parse(): Result.Result<FaceExpression, LoadpathError> {
    if (this.tokens.length === 0) {
      return Result.fail(
        invalid("The selector string is empty.", 'Write e.g. ">Z" or "%CYLINDER and |Z".'),
      )
    }
    const expr = this.or()
    if (Result.isFailure(expr)) return expr
    const extra = this.tokens[this.i]
    if (extra !== undefined) {
      return Result.fail(
        invalid(
          `Unexpected "${this.src.slice(extra.at, extra.end)}" at position ${extra.at + 1} in "${this.src}".`,
          extra.t === ")"
            ? "Remove the extra closing parenthesis."
            : 'Join selectors with "and" or "or", e.g. ">Z and %PLANE".',
        ),
      )
    }
    return expr
  }

  private binary(
    op: "and" | "or",
    next: () => Result.Result<FaceExpression, LoadpathError>,
  ): Result.Result<FaceExpression, LoadpathError> {
    const first = next()
    if (Result.isFailure(first)) return first
    const operands: FaceExpression[] = [first.success]
    while (this.tokens[this.i]?.t === op) {
      this.i++
      const operand = next()
      if (Result.isFailure(operand)) return operand
      operands.push(operand.success)
    }
    const [a, b, ...rest] = operands
    return Result.succeed(
      a !== undefined && b !== undefined ? { op, operands: [a, b, ...rest] } : first.success,
    )
  }

  private or = (): Result.Result<FaceExpression, LoadpathError> => this.binary("or", this.and)

  private and = (): Result.Result<FaceExpression, LoadpathError> => this.binary("and", this.unary)

  private unary = (): Result.Result<FaceExpression, LoadpathError> => {
    const token = this.tokens[this.i]
    if (token?.t !== "not") return this.primary()
    this.i++
    const operand = this.primary()
    if (Result.isFailure(operand)) return operand
    const next = this.tokens[this.i]
    if (next?.t === "and" || next?.t === "or") {
      const operandEnd = this.tokens[this.i - 1]?.end ?? next.at
      const levelEnd = this.levelEnd()
      const inner = this.src.slice(token.end, operandEnd).trim()
      const whole = this.src.slice(token.end, levelEnd).trim()
      return Result.fail(
        invalid(
          `"not ${whole}" is ambiguous: CadQuery reads it as "not (${whole})", most people as "(not ${inner}) ${this.src.slice(next.at, levelEnd).trim()}".`,
          `Add parentheses: "(not ${inner}) ${this.src.slice(next.at, levelEnd).trim()}" or "not (${whole})".`,
        ),
      )
    }
    return Result.succeed({ op: "not", operand: operand.success })
  }

  /** Where the current parenthesis level ends in the source. */
  private levelEnd(): number {
    let depth = 0
    for (let j = this.i; j < this.tokens.length; j++) {
      const t = this.tokens[j]
      if (t?.t === "(") depth++
      if (t?.t === ")") {
        if (depth === 0) return t.at
        depth--
      }
    }
    return this.src.length
  }

  private primary = (): Result.Result<FaceExpression, LoadpathError> => {
    const token = this.tokens[this.i]
    if (token === undefined) {
      return Result.fail(
        invalid(
          `"${this.src}" ends where a selector should follow.`,
          'Finish the expression, e.g. ">Z and %PLANE".',
        ),
      )
    }
    if (token.t === "atom") {
      this.i++
      return Result.succeed(token.expr)
    }
    if (token.t === "(") {
      this.i++
      const inner = this.or()
      if (Result.isFailure(inner)) return inner
      if (this.tokens[this.i]?.t !== ")") {
        return Result.fail(
          invalid(
            `"${this.src}" has an unclosed parenthesis at position ${token.at + 1}.`,
            "Close it with )",
          ),
        )
      }
      this.i++
      return inner
    }
    return Result.fail(
      invalid(
        `Expected a selector at position ${token.at + 1} in "${this.src}", found "${this.src.slice(token.at, token.end)}".`,
        token.t === "not"
          ? 'Put the negation in parentheses: "(not >Z)".'
          : 'Each "and"/"or" joins two selectors, e.g. "%PLANE and >Z".',
      ),
    )
  }
}

/** Parse a CadQuery-style selector string. Every failure is a SelectorInvalid with a fix. */
export const parseFaceExpression = (src: string): Result.Result<FaceExpression, LoadpathError> =>
  Result.flatMap(lex(src), (tokens) => new Parser(src, tokens).parse())

// ---------------------------------------------------------------------------------------------
// Canonical text

const isBinary = (e: FaceExpression): e is Extract<FaceExpression, { readonly op: "and" | "or" }> =>
  e.op === "and" || e.op === "or"

const formatAtom = (e: FaceExpression): string => {
  switch (e.op) {
    case "max":
    case "min":
      return `${e.op === "max" ? ">" : "<"}${e.axis}${e.index === null ? "" : `[${e.index}]`}`
    case "facing":
      return `${e.sign}${e.axis}`
    case "parallel":
      return `|${e.axis}`
    case "perpendicular":
      return `#${e.axis}`
    case "type":
      return `%${e.kind.toUpperCase()}`
    case "and":
    case "or":
    case "not":
      return formatFaceExpression(e)
  }
}

/** The canonical string: what a saved study stores and sentences quote. Parses back to `e`. */
export const formatFaceExpression = (e: FaceExpression): string => {
  if (e.op === "not") {
    const inner = formatFaceExpression(e.operand)
    return isBinary(e.operand) || e.operand.op === "not" ? `not (${inner})` : `not ${inner}`
  }
  if (isBinary(e)) {
    const last = e.operands.length - 1
    return e.operands
      .map((o, i) =>
        isBinary(o) || (o.op === "not" && i !== last)
          ? `(${formatFaceExpression(o)})`
          : formatFaceExpression(o),
      )
      .join(` ${e.op} `)
  }
  return formatAtom(e)
}

export const FaceExpressionSchema = stringCodec<FaceExpression>({
  identifier: "FaceExpression",
  description: `A CadQuery-style face selector string: ">Z" / "<Z" (faces furthest along +Z / -Z), ">Z[-2]" (second-highest level of planar faces normal to Z), "+Z" / "-Z" (planar faces facing that way), "|Z" / "#Z" (planar normal or cylinder axis parallel / perpendicular to Z), surface types ${TYPE_LIST}, combined with and, or, not and parentheses.`,
  examples: [">Z[-2]", "%CYLINDER and |Z", "(>X or <X) and %PLANE"],
  is: hasKey<FaceExpression>("op"),
  parse: parseFaceExpression,
  format: formatFaceExpression,
})

/** True when a string reads as a CadQuery selector rather than a geometry name. */
export const looksLikeFaceExpression = (s: string): boolean =>
  /^\s*[<>|#%+(-]/.test(s) || /\s(and|or)\s|^\s*not\s/i.test(s)
