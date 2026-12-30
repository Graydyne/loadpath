import { readFile, rename, rm, writeFile } from "node:fs/promises"
import { type TabId, tabsInOrder } from "@loadpath/contracts"
import type { Workspace } from "@loadpath/server"
import { Option, Schema } from "effect"

/*
 * The tabs a restart to update reopens. Before installing, every unsaved change has been saved or
 * let go (restart.ts asks, as quitting does), so each tab is its study file or an empty study:
 * the list of files and which tab was shown is all the new version needs. It opens them with the
 * ordinary tab commands, once; an ordinary launch finds no list and opens one empty tab.
 */

const KeptSchema = Schema.Struct({
  /** Each tab's study file, left to right; null for a tab with no file. */
  files: Schema.Array(Schema.NullOr(Schema.String)),
  shown: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const decodeKept = Schema.decodeUnknownOption(Schema.fromJsonString(KeptSchema))

const person = { kind: "human", name: "Loadpath" } as const

/** Write the open tabs to `file` (through a temp file, so a crash never leaves half of one). */
export const keepTabs = async (workspace: Workspace, file: string): Promise<void> => {
  const view = workspace.tabs()
  // A script's tab is made again by running the script; only the others are kept.
  const own = new Set(workspace.kept().map((t) => t.id))
  const tabs = tabsInOrder(view).filter((t) => own.has(t.id))
  const kept: typeof KeptSchema.Type = {
    files: tabs.map((t) => t.file),
    shown: Math.max(
      0,
      tabs.findIndex((t) => t.id === view.shown.id),
    ),
  }
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(kept)}\n`, { encoding: "utf8", mode: 0o600 })
  await rename(tmp, file)
}

/** Reopen the tabs `keepTabs` wrote, if it did, and delete its file; a study that fails is skipped. */
export const reopenTabs = async (
  workspace: Workspace,
  file: string,
  log: (line: string) => void,
): Promise<void> => {
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch {
    return
  }
  await rm(file, { force: true })
  const kept = Option.getOrNull(decodeKept(text))
  if (kept === null) {
    log("ignored an unreadable list of tabs to reopen")
    return
  }
  /** The tab each kept tab became; undefined when its study could not be opened. */
  const ids: (TabId | undefined)[] = []
  for (const [index, path] of kept.files.entries()) {
    // The launch's own first tab takes the first study; each later one opens a tab of its own.
    const command =
      index === 0
        ? path === null
          ? null
          : { cmd: "study.open", path }
        : path === null
          ? { cmd: "tab.open" }
          : { cmd: "tab.open", path }
    const reply = command === null ? null : await workspace.execute(command, person)
    if (reply !== null && !reply.ok) {
      log(`could not reopen ${path ?? "an empty tab"}: ${reply.error.message}`)
      ids.push(index === 0 ? workspace.tabs().shown.id : undefined)
      continue
    }
    ids.push(workspace.tabs().shown.id)
  }
  const shown = ids[kept.shown] ?? ids.findLast((id) => id !== undefined)
  if (shown !== undefined) await workspace.execute({ cmd: "tab.switch", tab: shown }, person)
  log(`reopened ${tabsInOrder(workspace.tabs()).length} tabs after the update`)
}
