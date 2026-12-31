import { type LoadpathErrorReply, personWords } from "@loadpath/contracts"
import { type ExecResult, isClientError } from "../protocol/rpc"

/*
 * A refusal is written for whoever sent the command, and most are sent by agents: its fix names the
 * next command. What the app keeps to show a person passes through here once, in the store, so no
 * dialog or toast has to remember to.
 */

const UNSAID = "That could not be done."

/** `error` in a person's words. The code, the details and whether to retry are as they were. */
export const errorForPerson = (error: LoadpathErrorReply): LoadpathErrorReply => ({
  ...error,
  message: personWords(error.message) || UNSAID,
  fix: personWords(error.fix),
})

/**
 * What a person's own command came back with, its refusal in their words. A lost connection is the
 * app's own sentence, written for a person already.
 */
export const resultForPerson = (result: ExecResult): ExecResult =>
  result.ok || isClientError(result.error)
    ? result
    : { ok: false, error: errorForPerson(result.error) }
