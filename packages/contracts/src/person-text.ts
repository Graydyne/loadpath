import { COMMAND_VALUE_SCHEMAS } from "./values"

/*
 * Words a person reads (sentences, status lines, toasts, dialogs) name a file by its name, never by
 * an absolute path, and never hold a system's error code: those are for agents (JSON fields) and
 * logs. Nor do they tell a person which command to send: that is an agent's fix, and the app offers
 * its own button. A sentence is written that way; `personWords` is for one that carries another program's or
 * the system's own words.
 */

/**
 * An absolute path: "/private/tmp/x", "/Users/maya/Application Support/x", "C:\Work\x". A folder's
 * name may hold spaces. A unit ("N/mm^2") or a URL ("https://…/a") is not one.
 */
const ABSOLUTE_PATH =
  /(?<![\w.~/:)…])\/(?:[^\s/"'“”,;:]+(?: [^\s/"'“”,;:]+)*\/)+[^\s/"'“”,;:]*|\b[A-Za-z]:\\[^\s"']+/g

/** Absolute paths in `text`, in order. */
export const absolutePaths = (text: string): string[] =>
  // A sentence's full stop or bracket after the path is not part of it.
  [...text.matchAll(ABSOLUTE_PATH)].map((m) => m[0].replace(/[.)]+$/, ""))

/** "listen EINVAL: …", "EACCES: …": Node's name for a system error, before its words. */
const SYSTEM_CODE = /\b(?:[a-z]+ )?E(?!RROR\b)[A-Z0-9]{3,}: /g
/** ", open '/x/y'": the call that failed, after them. */
const SYSTEM_CALL = /, [a-z]+(?: '[^']*'(?: -> '[^']*')?)?(?=$|[).])/g

const COMMANDS: ReadonlySet<string> = new Set(Object.keys(COMMAND_VALUE_SCHEMAS))

/** The commands `text` names, in order: "load.add". A face or a file ("face.top") is not one. */
export const commandsNamed = (text: string): string[] =>
  [...text.matchAll(/(?<![\w.])[a-z]+\.[a-zA-Z]+(?![\w]|\.\w)/g)]
    .map((m) => m[0])
    .filter((word) => COMMANDS.has(word))

/**
 * What is said before the reason: which step of several changes it was ("commands[2] (load.add): "),
 * and which field ("Invalid item.update command: field "value": ").
 */
const COMMAND_ENVELOPE =
  /^(?:commands\[\d+\] \([^)]*\): )?(?:Invalid [\w.]+ command: (?:field "[^"]*": )?)?/

/** The sentences of `text` that name no command. */
const withoutCommands = (text: string): string =>
  commandsNamed(text).length === 0
    ? text
    : text
        .replace(COMMAND_ENVELOPE, "")
        .split(/(?<=[.!?]["”)]?)(?<!e\.g\.)\s+(?=[A-Z“"]|[a-z]+\.[a-z])/)
        .filter((sentence) => commandsNamed(sentence).length === 0)
        .join(" ")

/**
 * `text` for a person: each absolute path cut to its file's name, system errors to their words,
 * and no sentence about which command to send. Empty when that was all it said.
 */
export const personWords = (text: string): string => {
  const uncoded = text.replaceAll(SYSTEM_CODE, "")
  const plain = withoutCommands(uncoded === text ? text : uncoded.replaceAll(SYSTEM_CALL, ""))
  return absolutePaths(plain).reduce(
    (said, path) => said.replace(path, path.split(/[\\/]/).findLast((part) => part !== "") ?? ""),
    plain,
  )
}
