import { Result } from "effect"

/*
 * The shape of a quantity written as arithmetic: "1200 N / 4", "2 kN + 300 N", "3 * 25.4 mm".
 * Recursive descent over + - * / and brackets; each number may carry a unit. Nothing is evaluated
 * here and nothing is ever handed to `eval`: `units.ts` walks the tree with each term's dimension.
 *
 *   sum     := product (("+" | "-") product)*
 *   product := unary (("*" | "/") unary)*
 *   unary   := ("+" | "-") unary | primary
 *   primary := number unit? | "(" sum ")"
 */

export type Expression =
  | { readonly kind: "term"; readonly number: string; readonly unit: string | null }
  | { readonly kind: "negate"; readonly of: Expression }
  | {
      readonly kind: "binary"
      readonly op: "+" | "-" | "*" | "/"
      readonly left: Expression
      readonly right: Expression
    }

/** Characters a unit is written with: "N", "m/s^2", "W/(m^2*K)", "g/cm³", "N·m". */
const UNIT_CHAR = /[A-Za-z0-9°µμ²³^/*·().%]/
/** A unit starts with a letter, a degree sign or a slash ("/K"). */
const UNIT_START = /[A-Za-z°µμ/%]/
const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/

/**
 * Parse `text` into an expression tree. `isUnit` says whether a run of characters is a unit Loadpath
 * knows; after a number the longest such run is its unit ("N" in "1200 N/4"), else the leading
 * letters are taken as an unknown unit for the caller to name. A refusal is one plain sentence.
 */
export const parseExpression = (
  text: string,
  isUnit: (unit: string) => boolean,
): Result.Result<Expression, string> => {
  let i = 0
  const skip = () => {
    while (i < text.length && /\s/.test(text[i] ?? "")) i++
  }
  const peek = () => {
    skip()
    return text[i]
  }

  const unitAfterNumber = (): string | null => {
    skip()
    if (!UNIT_START.test(text[i] ?? "")) return null
    let end = i
    while (end < text.length && UNIT_CHAR.test(text[end] ?? "")) end++
    for (let k = end; k > i; k--) {
      const candidate = text.slice(i, k)
      if (isUnit(candidate)) {
        i = k
        return candidate
      }
    }
    // Not a known unit: its letters are, so the caller can say "furlongs" is not a unit.
    const letters = /^[A-Za-z°µμ]+/.exec(text.slice(i))
    if (letters === null) return null
    i += letters[0].length
    return letters[0]
  }

  type Step = Result.Result<Expression, string>

  const primary = (): Step => {
    const c = peek()
    if (c === undefined) return Result.fail("It ends where a number should be.")
    if (c === "(") {
      i++
      const inner = sum()
      if (Result.isFailure(inner)) return inner
      if (peek() !== ")") return Result.fail("It is missing a closing bracket.")
      i++
      return inner
    }
    const number = NUMBER.exec(text.slice(i))
    if (number === null) return Result.fail(`"${text.slice(i).trim()}" is not a number.`)
    i += number[0].length
    return Result.succeed({ kind: "term", number: number[0], unit: unitAfterNumber() })
  }

  const unary = (): Step => {
    const c = peek()
    if (c === "+" || c === "-") {
      i++
      if (peek() === undefined) return Result.fail(`There is nothing after ${c}.`)
      const of = unary()
      if (Result.isFailure(of)) return of
      return Result.succeed(c === "-" ? { kind: "negate", of: of.success } : of.success)
    }
    return primary()
  }

  const chain = (ops: readonly ("+" | "-" | "*" | "/")[], operand: () => Step): Step => {
    let left = operand()
    while (Result.isSuccess(left)) {
      const c = peek()
      const op = ops.find((o) => o === c)
      if (op === undefined) return left
      i++
      if (peek() === undefined) return Result.fail(`There is nothing after ${op}.`)
      const right = operand()
      if (Result.isFailure(right)) return right
      left = Result.succeed({ kind: "binary", op, left: left.success, right: right.success })
    }
    return left
  }

  const product = (): Step => chain(["*", "/"], unary)
  const sum = (): Step => chain(["+", "-"], product)

  const tree = sum()
  if (Result.isFailure(tree)) return tree
  const rest = peek()
  if (rest === ")") return Result.fail("It has a closing bracket with no opening one.")
  if (rest !== undefined) return Result.fail(`"${text.slice(i).trim()}" is not part of a sum.`)
  return tree
}
