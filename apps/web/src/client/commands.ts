import {
  type Author,
  type CommandClient,
  type LoadpathError,
  commandClient,
  errorFromReply,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { ClientError, ExecError, ExecResult } from "../protocol/rpc"
import type { SessionClient } from "./session-client"

/*
 * The typed CommandClient over the app's session (the WebSocket server or the in-browser mock):
 * `run(command)` answers the command's own value type, decoded once here, as a plain Promise.
 */

const isClientError = (error: ExecError): error is ClientError =>
  error.code === "Disconnected" || error.code === "ProtocolViolation"

/** A transport failure in the closed error set every other surface uses. */
const asLoadpathError = (error: ExecError): LoadpathError =>
  !isClientError(error)
    ? errorFromReply(error)
    : loadpathError(
        error.code === "Disconnected" ? "AppDisconnected" : "UnexpectedResult",
        error.message,
        error.fix,
      )

const outcome = (result: ExecResult): Result.Result<unknown, LoadpathError> =>
  result.ok ? Result.succeed(result.value) : Result.fail(asLoadpathError(result.error))

/** Commands to `client` as `author`, each value typed by its command name. */
export const commandsOf = (client: Pick<SessionClient, "execute">, author: Author): CommandClient =>
  commandClient(async (command, as) => outcome(await client.execute(command, as)), author)
