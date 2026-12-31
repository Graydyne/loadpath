import type { CommandResult, LoadpathErrorReply, RetryDisposition } from "@loadpath/contracts"

/*
 * The errors and results the app's session clients answer with. The wire itself is typed and
 * decoded by the shared method table in @loadpath/contracts (rpc.ts).
 */

/** Errors the client itself produces: the server never sent these. */
type ClientErrorCode = "Disconnected" | "ProtocolViolation"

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

/** An error of the connection, not an answer from the server. */
export const isClientError = (error: ExecError): error is ClientError =>
  error.code === "Disconnected" || error.code === "ProtocolViolation"

const SAME_VERSION = "Update Loadpath so the app and its server are the same version, then reload."

/**
 * A message from the server this app could not read. Plain words only: the decoder's detail
 * (a schema path such as `["results"]["summary"]`) is for the log, never the person, so it is
 * written to the console here and kept out of the message.
 */
export const protocolViolation = (what: string, detail: string): ClientError => {
  console.error(`Loadpath server: the ${what} did not decode: ${detail}`)
  return {
    code: "ProtocolViolation",
    retry: "never",
    message: "The Loadpath server sent something this version of the app can't read.",
    fix: SAME_VERSION,
  }
}

/** The server's hello names another protocol: the two halves of Loadpath are different builds. */
export const versionMismatch = (server: { readonly version: string }): ClientError => ({
  code: "ProtocolViolation",
  retry: "never",
  message: `This app and the Loadpath server it is talking to are different versions (the server is ${server.version}).`,
  fix: SAME_VERSION,
})

/** Said in place of results kept by another version, which this app cannot read. */
export const RESULTS_FROM_ANOTHER_VERSION =
  "This study's results came from a different version of Loadpath. Run it again to refresh them."
