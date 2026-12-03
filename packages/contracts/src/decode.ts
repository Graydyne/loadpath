import { Result, Schema, SchemaAST, SchemaIssue } from "effect"
import { type LoadpathError, type LoadpathErrorCode, loadpathError } from "./errors"
import { closestMatches, quoteList } from "./text"

/** The single most useful problem in an issue tree, phrased as a sentence fragment. */
interface Leaf {
  readonly path: readonly PropertyKey[]
  /** Reads after the field name: 'is required', ': "5 mm" is a length, ...'. */
  readonly message: string
  readonly fix: string | null
  readonly code: string | null
  /** True for unknown or missing keys: the input has a different shape, not a bad value. */
  readonly structural?: boolean
  /** True when the input is not even the right type (a string where an object goes). */
  readonly mismatch?: boolean
}

const annotationString = (ast: SchemaAST.AST, key: string): string | null => {
  const value = ast.annotations?.[key]
  return typeof value === "string" ? value : null
}

const literalsOf = (ast: SchemaAST.AST): readonly string[] | null => {
  if (SchemaAST.isLiteral(ast) && typeof ast.literal === "string") return [ast.literal]
  if (!SchemaAST.isUnion(ast)) return null
  const all = ast.types.map(literalsOf)
  return all.every((l) => l !== null) ? all.flat() : null
}

/** What a schema node expects, in words. `expected` annotations win, then literal lists. */
const describeAst = (ast: SchemaAST.AST): string => {
  const expected = annotationString(ast, "expected")
  if (expected !== null) return expected
  const literals = literalsOf(ast)
  if (literals !== null)
    return literals.length === 1 ? `"${literals[0]}"` : `one of ${quoteList(literals)}`
  if (SchemaAST.isString(ast)) return "a string"
  if (SchemaAST.isNumber(ast)) return "a number"
  if (SchemaAST.isBoolean(ast)) return "true or false"
  if (SchemaAST.isArrays(ast)) return "an array"
  if (SchemaAST.isObjects(ast)) {
    return ast.propertySignatures.length === 0
      ? "an object"
      : `an object with ${quoteList(ast.propertySignatures.map((p) => String(p.name)))}`
  }
  if (SchemaAST.isUnion(ast)) return ast.types.map(describeAst).join(" or ")
  return annotationString(ast, "description") ?? "a different value"
}

const inputOf = (issue: SchemaIssue.Issue): string | null => {
  if (!SchemaIssue.hasInput(issue)) return null
  const json = JSON.stringify(issue.input)
  if (json === undefined) return null
  return json.length > 60 ? `${json.slice(0, 57)}...` : json
}

const keysOf = (ast: SchemaAST.AST | null): readonly string[] =>
  ast !== null && SchemaAST.isObjects(ast) ? ast.propertySignatures.map((p) => String(p.name)) : []

const invalidType = (
  ast: SchemaAST.AST,
  issue: SchemaIssue.Issue,
  path: readonly PropertyKey[],
): Leaf => {
  const encoded = SchemaAST.toEncoded(ast)
  const got = inputOf(issue)
  const literals = literalsOf(encoded)
  const suggestion =
    literals !== null && SchemaIssue.hasInput(issue) && typeof issue.input === "string"
      ? closestMatches(issue.input, literals, 1)[0]
      : undefined
  return {
    path,
    message: `must be ${describeAst(encoded)}${got === null ? "" : `, got ${got}`}${suggestion === undefined ? "" : `; did you mean "${suggestion}"?`}`,
    fix: null,
    code: null,
    mismatch: true,
  }
}

const firstLeaf = (
  issue: SchemaIssue.Issue,
  path: readonly PropertyKey[],
  parent: SchemaAST.AST | null,
): Leaf => {
  if (issue instanceof SchemaIssue.Pointer)
    return firstLeaf(issue.issue, [...path, ...issue.path], parent)
  if (issue instanceof SchemaIssue.Composite) return firstLeaf(issue.issues[0], path, issue.ast)
  if (issue instanceof SchemaIssue.Encoding) return firstLeaf(issue.issue, path, parent)
  if (issue instanceof SchemaIssue.Filter) {
    const inner = firstLeaf(issue.issue, path, parent)
    if (inner.message !== "") return inner
    const message = issue.filter.annotations?.message
    const expected = issue.filter.annotations?.expected
    return {
      ...inner,
      message:
        typeof message === "string"
          ? `: ${message}`
          : `must be ${typeof expected === "string" ? expected : "valid"}`,
    }
  }
  if (issue instanceof SchemaIssue.AnyOf) {
    // Prefer the member that got furthest into the input: it is what the author was writing.
    const leaves = issue.issues.map((i) => firstLeaf(i, path, parent))
    // A key mismatch means "wrong member", so on equal depth a real value error wins.
    const rank = (leaf: Leaf) => leaf.path.length * 2 + (leaf.structural ? 0 : 1)
    const deepest = leaves.reduce<Leaf | null>(
      (best, leaf) => (best === null || rank(leaf) > rank(best) ? leaf : best),
      null,
    )
    if (deepest !== null && deepest.path.length > path.length) return deepest
    // Only one member took the input's type (an object, not a string): its complaint is the one.
    const typed = leaves.filter((l) => l.mismatch !== true)
    if (typed.length === 1 && typed[0] !== undefined) return typed[0]
    const coded = leaves.find((l) => l.code !== null)
    return coded ?? invalidType(issue.ast, issue, path)
  }
  if (issue instanceof SchemaIssue.InvalidType) return invalidType(issue.ast, issue, path)
  if (issue instanceof SchemaIssue.InvalidValue) {
    const message = issue.annotations?.message
    const fix = issue.annotations?.fix
    const code = issue.annotations?.code
    return {
      path,
      message: typeof message === "string" ? `: ${message}` : "",
      fix: typeof fix === "string" ? fix : null,
      code: typeof code === "string" ? code : null,
    }
  }
  if (issue instanceof SchemaIssue.MissingKey) {
    const last = path[path.length - 1]
    return typeof last === "number"
      ? { path: path.slice(0, -1), message: "needs at least one entry", fix: null, code: null }
      : { path, message: "is required", fix: null, code: null, structural: true }
  }
  if (issue instanceof SchemaIssue.UnexpectedKey) {
    const key = String(path[path.length - 1] ?? "")
    const allowed = keysOf(parent)
    const suggestion = closestMatches(key, allowed, 1)[0]
    return {
      path,
      message: `is not a known field${suggestion === undefined ? "" : `; did you mean "${suggestion}"?`}`,
      fix: allowed.length > 0 ? `Allowed fields: ${quoteList(allowed)}.` : null,
      code: null,
      structural: true,
    }
  }
  if (issue instanceof SchemaIssue.Forbidden) {
    const message = issue.annotations?.message
    return {
      path,
      message: `: ${typeof message === "string" ? message : "is not allowed"}`,
      fix: null,
      code: null,
    }
  }
  // Only OneOf remains: the input matched several union members.
  return { path, message: "matches more than one form; make it unambiguous", fix: null, code: null }
}

export const formatPath = (path: readonly PropertyKey[]): string =>
  path.reduce<string>(
    (acc, key) =>
      typeof key === "number" || /^[0-9]+$/.test(String(key))
        ? `${acc}[${String(key)}]`
        : acc === ""
          ? String(key)
          : `${acc}.${String(key)}`,
    "",
  )

export interface DecodeContext {
  /** What is being decoded, for the message: "load.add command", "study file". */
  readonly what: string
  /** Error code for the returned LoadpathError. */
  readonly code: LoadpathErrorCode
  /** A valid example to show in the fix. */
  readonly example?: unknown
}

const sentence = (s: string): string => (/[.?!]$/.test(s) ? s : `${s}.`)

/** Turn a schema issue into a LoadpathError naming the field and, if given, a valid example. */
export const issueToError = (issue: SchemaIssue.Issue, context: DecodeContext): LoadpathError => {
  const leaf = firstLeaf(issue, [], null)
  const field = formatPath(leaf.path)
  const subject = field === "" ? "" : ` field "${field}"`
  const body = leaf.message.startsWith(": ")
    ? `${subject === "" ? " " : `${subject}: `}${leaf.message.slice(2)}`
    : `${subject} ${leaf.message}`
  const message = sentence(
    `Invalid ${context.what}:${body.replace(/^:/, "")}`.replace(/:\s*:/, ":"),
  )
  const example =
    context.example === undefined
      ? ""
      : ` Example of a valid ${context.what}: ${JSON.stringify(context.example)}`
  const fix = `${leaf.fix ?? (field === "" ? "Correct the value." : `Correct "${field}".`)}${example}`
  return loadpathError(context.code, message, fix, {
    path: leaf.path.map(String),
    ...(leaf.code === null ? {} : { reason: leaf.code }),
  })
}

/**
 * Decode unknown input with a schema, rejecting unknown fields, and turn failures into a
 * LoadpathError. This is the one way external data enters typed code.
 */
export const decodeOrError = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  input: unknown,
  context: DecodeContext,
): Result.Result<S["Type"], LoadpathError> =>
  Result.mapError(
    Schema.decodeUnknownResult(schema)(input, { onExcessProperty: "error", reportInput: true }),
    (error) => issueToError(error.issue, context),
  )
