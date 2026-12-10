import { Schema } from "effect"

/*
 * Which folders agents may read from and write to, as a session holds them and the app shows
 * them. A person's own actions are never limited; the session checks every path an agent's
 * command names against these (session-core paths.ts), after resolving links and "..".
 */

export const AgentFoldersSchema = Schema.Struct({
  /** Folders an agent may read files in; null: any folder. */
  read: Schema.NullOr(Schema.Array(Schema.String)),
  /**
   * Folders an agent may write files in. With `studyFolder`, besides the study folder (the
   * default); without it, only these (a limit someone set).
   */
  write: Schema.Array(Schema.String),
  /** Whether the study folder is writable too (no write limit was set). */
  studyFolder: Schema.Boolean,
  /** The person's home folder, so paths read as "~/Studies"; null when unknown. */
  home: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AgentFolders" })
export type AgentFolders = typeof AgentFoldersSchema.Type

/** No limit set: read anywhere, write in the study folder. */
export const DEFAULT_AGENT_FOLDERS: AgentFolders = {
  read: null,
  write: [],
  studyFolder: true,
  home: null,
}

/** `path` with the home folder written as "~": "~/Studies". */
export const tildePath = (path: string, home: string | null): string => {
  if (home === null || home === "") return path
  const trimmed = home.replace(/[\\/]+$/, "")
  if (path === trimmed) return "~"
  for (const sep of ["/", "\\"])
    if (path.startsWith(`${trimmed}${sep}`)) return `~${path.slice(trimmed.length)}`
  return path
}

/** "a", "a and b", "a, b and c". */
const andList = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`

/** Where an agent may write, in words: "the study folder and ~/Shared", or "~/Studies". */
export const agentWriteWords = (folders: AgentFolders): string => {
  const roots = folders.write.map((p) => tildePath(p, folders.home))
  if (folders.studyFolder) return andList(["the study folder", ...roots])
  return roots.length === 0 ? "" : andList(roots)
}

/** Where an agent may read, in words; null when it may read anywhere. */
export const agentReadWords = (folders: AgentFolders): string | null =>
  folders.read === null ? null : andList(folders.read.map((p) => tildePath(p, folders.home)))

/** One plain line for the Connect dialog and Settings. */
export const agentFoldersLine = (folders: AgentFolders): string => {
  const read = agentReadWords(folders)
  const write = agentWriteWords(folders)
  const reads =
    read === null ? "read any file" : read === "" ? "read no files" : `read only in ${read}`
  const writes = write === "" ? "write no files" : `write only in ${write}`
  return `Agents may ${reads} and ${writes}.`
}
