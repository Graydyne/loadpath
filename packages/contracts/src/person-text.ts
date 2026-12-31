/*
 * Words a person reads (sentences, status lines, toasts, dialogs) name a file by its name, never by
 * an absolute path, and never hold a system's error code: those are for agents (JSON fields) and
 * logs. A sentence is written that way; `personWords` is for one that carries another program's or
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

/** `text` with each absolute path cut to its file's name, and system errors to their words. */
export const personWords = (text: string): string => {
  const uncoded = text.replaceAll(SYSTEM_CODE, "")
  const plain = uncoded === text ? text : uncoded.replaceAll(SYSTEM_CALL, "")
  return absolutePaths(plain).reduce(
    (said, path) => said.replace(path, path.split(/[\\/]/).findLast((part) => part !== "") ?? ""),
    plain,
  )
}
