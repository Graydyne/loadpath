import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { dirname } from "node:path"
import { type LoadpathError, loadpathError } from "@loadpath/contracts"
import { Result } from "effect"
import { type Plan, SERVER_NAME, isRecord, readIfExists, tomlOthers } from "./mcp-clients.ts"

/*
 * Writing a plan into an agent's config, which other programs own and rewrite (Claude Code
 * rewrites ~/.claude.json often). Before anything is written: the file must still be what the plan
 * read, and the new text must parse and leave every other server and key exactly as it was. Then
 * the file is backed up beside itself and replaced atomically, keeping its permissions and
 * writing through a symlink (dotfile managers link these files), and read back.
 */

/** Where the file is copied before Loadpath writes it; each write replaces the last copy. */
export const backupOf = (path: string): string => `${path}.loadpath-backup`

const refused = (path: string, why: string): LoadpathError =>
  loadpathError(
    "ClientConfigUnreadable",
    `${path} ${why}; nothing was changed.`,
    "Try again. If it repeats, add the entry by hand: `loadpath mcp setup <client> --dry-run` shows it.",
  )

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const parsed = (text: string | null): Readonly<Record<string, unknown>> | null => {
  if (text === null || text.trim() === "") return {}
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

type Doc = Readonly<Record<string, unknown>>

/** A config's own settings: everything but its server list. */
const keys = (doc: Doc) => Object.keys(doc).filter((k) => k !== "mcpServers")

const servers = (doc: Doc): Doc => {
  const list = doc["mcpServers"]
  return isRecord(list) ? list : {}
}

/** Why the plan's text would change more than Loadpath's own entry; null when it would not. */
const changesOthers = (plan: Plan): string | null => {
  if (plan.format === "toml")
    return same(tomlOthers(plan.before ?? ""), tomlOthers(plan.text))
      ? null
      : "would change lines outside Loadpath's own table"
  const before = parsed(plan.before)
  const after = parsed(plan.text)
  if (before === null) return "is not valid JSON"
  if (after === null) return "would not be valid JSON after the change"
  const changedKey = [...new Set([...keys(before), ...keys(after)])].find(
    (k) => !same(before[k], after[k]),
  )
  if (changedKey !== undefined) return `would change its "${changedKey}" setting`
  const [was, now] = [servers(before), servers(after)]
  const other = [...new Set([...Object.keys(was), ...Object.keys(now)])].find(
    (k) => k !== SERVER_NAME && !same(was[k], now[k]),
  )
  return other === undefined ? null : `would change the other server "${other}"`
}

/** Write a plan. Unchanged plans write nothing. */
export const applyPlan = (
  plan: Plan,
  read: (path: string) => string | null = readIfExists,
): Result.Result<void, LoadpathError> => {
  if (plan.action === "unchanged") return Result.succeed(undefined)
  if (read(plan.path) !== plan.before)
    return Result.fail(refused(plan.path, "changed while Loadpath was preparing its edit"))
  const problem = changesOthers(plan)
  if (problem !== null) return Result.fail(refused(plan.path, problem))
  const exists = existsSync(plan.path)
  const target = exists ? realpathSync(plan.path) : plan.path
  try {
    mkdirSync(dirname(target), { recursive: true })
    if (exists) copyFileSync(target, backupOf(target))
    const temporary = `${target}.loadpath-${process.pid}.tmp`
    writeFileSync(temporary, plan.text, { mode: 0o600 })
    if (exists) chmodSync(temporary, statSync(target).mode & 0o777)
    renameSync(temporary, target)
  } catch (error) {
    return Result.fail(
      refused(
        plan.path,
        `could not be written (${error instanceof Error ? error.message : String(error)})`,
      ),
    )
  }
  if (read(plan.path) !== plan.text)
    return Result.fail(
      loadpathError(
        "ClientConfigUnreadable",
        `${plan.path} did not read back as written; another program may have written it at the same moment.`,
        `Check the file; the copy from before Loadpath wrote it is ${backupOf(target)}.`,
      ),
    )
  return Result.succeed(undefined)
}
