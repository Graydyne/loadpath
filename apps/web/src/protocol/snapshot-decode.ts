import { type StudySnapshot, decodeRpcResult, isRecord } from "@loadpath/contracts"
import { Result } from "effect"
import { RESULTS_FROM_ANOTHER_VERSION, protocolViolation } from "./rpc"

/*
 * The study snapshot as the app reads it. Results are the part most likely to come from another
 * version (kept beside a study, made by an older build): when only they cannot be read, the study
 * opens without them and says to run again, never a blank app. Anything else unreadable is a
 * version mismatch, said in plain words (rpc.ts protocolViolation).
 */

/** What the results bring into a snapshot: dropped together when they cannot be read. */
const RESULT_KEYS = ["results", "previousResults", "design"] as const

export function decodeSnapshot(raw: unknown): StudySnapshot {
  const decoded = decodeRpcResult("snapshot", raw)
  if (Result.isSuccess(decoded)) return decoded.success
  if (isRecord(raw)) {
    const rest = Object.fromEntries(
      Object.entries(raw).filter(([k]) => !(RESULT_KEYS as readonly string[]).includes(k)),
    )
    const without = decodeRpcResult("snapshot", {
      ...rest,
      results: null,
      resultsNote: RESULTS_FROM_ANOTHER_VERSION,
    })
    if (Result.isSuccess(without)) {
      console.error(`Loadpath server: results did not decode: ${decoded.failure.message}`)
      return without.success
    }
  }
  throw protocolViolation("snapshot", decoded.failure.message)
}
