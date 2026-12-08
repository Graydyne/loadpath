import type { Brand } from "effect"

/*
 * The one boundary between what the session knows and what may leave it in a draft issue
 * (diagnostics.ts). A draft's link and file are built only from `Redacted` text, which only
 * `redact` makes, so nothing unredacted can reach them.
 */

/** Text with the home folder, the user name and token contents removed. */
export type Redacted = string & Brand.Brand<"Redacted">

/** What must never leave the machine, as the host knows it (empty strings: nothing to hide). */
export interface Privacy {
  /** The user's home folder, e.g. "/Users/maya" or "C:\\Users\\Maya". */
  readonly home: string
  readonly user: string
  /** The contents of token files (the agent token): removed whole and token by token. */
  readonly secrets: readonly string[]
}

/** A host with no user files (the browser demo): nothing to hide. */
export const NOTHING_PRIVATE: Privacy = { home: "", user: "", secrets: [] }

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Longest first, so a longer spelling is replaced before a shorter one inside it. */
const byLength = (list: readonly string[]): string[] =>
  [...new Set(list.filter((s) => s !== ""))].toSorted((a, b) => b.length - a.length)

/** The ways a path is written in logs and JSON: as is, JSON-escaped, with slashes, in a URL. */
const pathSpellings = (path: string): string[] => {
  const slashed = path.replaceAll("\\", "/")
  return byLength([path, path.replaceAll("\\", "\\\\"), slashed, encodeURI(slashed)])
}

/** A secret whole, and each token-like run inside it (a token is quoted in a header, too). */
const secretSpellings = (secret: string): string[] =>
  byLength([secret, secret.trim(), ...(secret.match(/[A-Za-z0-9_-]{16,}/g) ?? [])])

const replaceAll = (text: string, spellings: readonly string[], by: string): string =>
  spellings.reduce((t, s) => t.replace(new RegExp(escape(s), "gi"), by), text)

/** `text` without the home folder (written ~), the user name (<user>) or any secret (<redacted>). */
export const redact = (text: string, privacy: Privacy): Redacted => {
  const noSecrets = replaceAll(
    text,
    byLength(privacy.secrets.flatMap(secretSpellings)),
    "<redacted>",
  )
  const noHome =
    privacy.home === "" ? noSecrets : replaceAll(noSecrets, pathSpellings(privacy.home), "~")
  const user = privacy.user.trim()
  const noUser =
    user === ""
      ? noHome
      : noHome.replace(
          new RegExp(`(?<![\\p{L}\\p{N}_])${escape(user)}(?![\\p{L}\\p{N}_])`, "giu"),
          "<user>",
        )
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand's one maker
  return noUser as Redacted
}
