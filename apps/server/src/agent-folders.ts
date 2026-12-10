import { homedir } from "node:os"
import { delimiter, resolve } from "node:path"
import type { AgentLimits } from "@loadpath/session-core"
import { cliTokenDir, desktopTokenDir } from "./agent-token.ts"

/*
 * Which folders agents may read from and write to, from the three places a company or a person
 * can say so. For each of read and write separately, the first that says anything wins:
 *
 *   1. the environment: LOADPATH_AGENT_READ, LOADPATH_AGENT_WRITE (folders separated by the
 *      platform's path list separator, ":" on macOS and Linux, ";" on Windows), so a company can
 *      set it for every launch and no flag or setting widens it;
 *   2. the command line: `--read-root` and `--write-root` on `loadpath mcp` and `loadpath serve`;
 *   3. the app's settings (preferences.json `agentFolders`).
 *
 * Nothing said: agents read any file and write in the study folder (and `--allow` folders).
 */

const AGENT_READ_ENV = "LOADPATH_AGENT_READ"
const AGENT_WRITE_ENV = "LOADPATH_AGENT_WRITE"

/** Folder limits as given: null where a source says nothing. */
export interface FolderLimits {
  /** The only folders agents may read in; null: any. */
  readonly read: readonly string[] | null
  /** The only folders agents may write in; null: the study folder (the default). */
  readonly write: readonly string[] | null
}

export const NO_FOLDER_LIMITS: FolderLimits = { read: null, write: null }

/** The folders in an environment variable's value, absolute; null when it is unset or empty. */
const listOf = (value: string | undefined): readonly string[] | null => {
  if (value === undefined) return null
  const dirs = value
    .split(delimiter)
    .map((d) => d.trim())
    .filter((d) => d !== "")
  return dirs.length === 0 ? null : dirs.map((d) => resolve(d))
}

/** What the environment says. */
export const envFolderLimits = (env: NodeJS.ProcessEnv = process.env): FolderLimits => ({
  read: listOf(env[AGENT_READ_ENV]),
  write: listOf(env[AGENT_WRITE_ENV]),
})

/** What flags say: each list absolute, null when no flag was given. */
export const flagFolderLimits = (flags: {
  readonly read?: readonly string[] | undefined
  readonly write?: readonly string[] | undefined
}): FolderLimits => ({
  read:
    flags.read === undefined || flags.read.length === 0 ? null : flags.read.map((d) => resolve(d)),
  write:
    flags.write === undefined || flags.write.length === 0
      ? null
      : flags.write.map((d) => resolve(d)),
})

/** The sources merged, most authoritative first: the first non-null list of each wins. */
export const mergeFolderLimits = (...sources: readonly FolderLimits[]): FolderLimits => ({
  read: sources.find((s) => s.read !== null)?.read ?? null,
  write: sources.find((s) => s.write !== null)?.write ?? null,
})

/**
 * Loadpath's own folders, which no agent may read or write whatever the limits: the CLI's
 * (~/.loadpath, its token files and recovery copies) and the desktop app's (its settings, token
 * files and recovery copies). Writing there could widen an agent's own limits.
 */
export const loadpathFolders = (env: NodeJS.ProcessEnv = process.env): readonly string[] => [
  cliTokenDir(env),
  desktopTokenDir(undefined, env),
]

const homeFolder = (): string | null => {
  try {
    return homedir()
  } catch {
    return null
  }
}

/** The limits a session checks: `limits` with Loadpath's own folders guarded. */
export const agentLimitsOf = (
  limits: FolderLimits,
  guarded: readonly string[] = loadpathFolders(),
): AgentLimits => ({
  read: limits.read,
  write: limits.write,
  guarded: guarded.map((d) => resolve(d)),
  home: homeFolder(),
})
