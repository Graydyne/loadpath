import {
  CommandResultSchema,
  type CommandResult,
  type LoadpathErrorReply,
  type RetryDisposition,
  SessionEventSchema,
  type SessionEvent,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { StudySnapshotSchema, type StudySnapshot } from "./snapshot"

/*
 * JSON-RPC 2.0 messages from `loadpath serve`. Every frame is parsed here, once; the rest of the
 * app only sees typed values. A frame that does not decode is a protocol violation, reported with
 * the schema's path so a version mismatch is easy to spot.
 */

const RpcErrorSchema = Schema.Struct({
  code: Schema.Finite,
  message: Schema.String,
  data: Schema.optionalKey(Schema.Unknown),
})

const ResponseSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Union([Schema.Finite, Schema.String, Schema.Null]),
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(RpcErrorSchema),
})

const NotificationSchema = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  method: Schema.Literal("event"),
  params: Schema.Unknown,
})

export type RpcFrame =
  | { readonly kind: "response"; readonly id: number; readonly result: unknown }
  | { readonly kind: "error"; readonly id: number | null; readonly message: string }
  | { readonly kind: "event"; readonly event: SessionEvent }
  | { readonly kind: "invalid"; readonly reason: string }

const describeIssue = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Parse one WebSocket text frame. */
export function parseFrame(text: string): RpcFrame {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { kind: "invalid", reason: "The server sent a frame that is not JSON." }
  }
  const note = Schema.decodeUnknownResult(NotificationSchema)(json)
  if (Result.isSuccess(note)) {
    const event = Schema.decodeUnknownResult(SessionEventSchema)(note.success.params)
    return Result.isSuccess(event)
      ? { kind: "event", event: event.success }
      : { kind: "invalid", reason: `Unrecognised event: ${describeIssue(event.failure)}` }
  }
  const res = Schema.decodeUnknownResult(ResponseSchema)(json)
  if (Result.isFailure(res)) {
    return { kind: "invalid", reason: `Unrecognised message: ${describeIssue(res.failure)}` }
  }
  const { id, error, result } = res.success
  const numericId = typeof id === "number" ? id : null
  if (error !== undefined) return { kind: "error", id: numericId, message: error.message }
  if (numericId === null) return { kind: "invalid", reason: "A response arrived without an id." }
  return { kind: "response", id: numericId, result }
}

/** Errors the client itself produces: the server never sent these. */
export type ClientErrorCode = "Disconnected" | "ProtocolViolation"

export interface ClientError {
  readonly code: ClientErrorCode
  readonly message: string
  readonly fix: string
  /** As on server errors: a dropped connection is safe to retry, a version mismatch never. */
  readonly retry: RetryDisposition
}

/** What executing a command can come back as: the server's answer, or a transport failure. */
export type ExecResult = CommandResult | { readonly ok: false; readonly error: ClientError }
/** Every error the UI sees says whether retrying can help; offer a retry only when "safe". */
export type ExecError = LoadpathErrorReply | ClientError

export const protocolViolation = (what: string, reason: string): ClientError => ({
  code: "ProtocolViolation",
  retry: "never",
  message: `The server's ${what} did not match this version of the app: ${reason}`,
  fix: "Update Loadpath so the app and the server are the same version, then reload.",
})

export function decodeCommandResult(raw: unknown): ExecResult {
  const decoded = Schema.decodeUnknownResult(CommandResultSchema)(raw)
  return Result.isSuccess(decoded)
    ? decoded.success
    : { ok: false, error: protocolViolation("command result", describeIssue(decoded.failure)) }
}

export function decodeSnapshot(
  raw: unknown,
):
  | { readonly ok: true; readonly snapshot: StudySnapshot }
  | { readonly ok: false; readonly error: ClientError } {
  const decoded = Schema.decodeUnknownResult(StudySnapshotSchema)(raw)
  return Result.isSuccess(decoded)
    ? { ok: true, snapshot: decoded.success }
    : { ok: false, error: protocolViolation("snapshot", describeIssue(decoded.failure)) }
}
