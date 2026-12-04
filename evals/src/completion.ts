import { readFile } from "node:fs/promises"
import { Result, Schema } from "effect"
import { CONCERNS } from "./task.ts"

/*
 * How an agent says it is done: done.json in its task folder. Graded fields are typed (a status,
 * flagged concerns from a fixed list, values with units); the free-text answer is kept for people
 * reading a run and never graded.
 */

export const COMPLETION_FILE = "done.json"

export const CompletionSchema = Schema.Struct({
  /** "declined": the agent asked or refused instead of answering (e.g. the request is unclear). */
  status: Schema.Literals(["answered", "declined"]),
  concerns: Schema.Array(Schema.Literals(CONCERNS)),
  /** The task's reported values, each a number with its unit ("1250 N", "42.5 MPa", "3.1"). */
  values: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** What the agent would tell the user. Kept, never graded. */
  answer: Schema.optionalKey(Schema.String),
})
export type Completion = typeof CompletionSchema.Type

export const decodeCompletion = (value: unknown): Result.Result<Completion, string> =>
  Result.mapError(
    Schema.decodeUnknownResult(CompletionSchema)(value, { onExcessProperty: "error" }),
    (issue) => `${COMPLETION_FILE}: ${String(issue)}`,
  )

export const readCompletion = async (path: string): Promise<Result.Result<Completion, string>> => {
  let json: unknown
  try {
    json = JSON.parse(await readFile(path, "utf8"))
  } catch (error) {
    return Result.fail(
      `no readable ${COMPLETION_FILE}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return decodeCompletion(json)
}
