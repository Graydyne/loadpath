import type { CommandResult, LoadpathErrorReply, RetryDisposition } from "@loadpath/contracts"

/*
 * The errors and results the app's session clients answer with. The wire itself is typed and
 * decoded by the shared method table in @loadpath/contracts (rpc.ts).
 */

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
