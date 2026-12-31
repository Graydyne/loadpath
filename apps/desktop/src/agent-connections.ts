import { existsSync } from "node:fs"
import { basename, isAbsolute } from "node:path"
import {
  CLIENTS,
  CLIENT_INFO,
  type Client,
  type Launch,
  type Machine,
  clientFound,
  installedLaunch,
  planRemove,
  planSetup,
} from "@loadpath/cli/mcp-clients"
import { applyPlan } from "@loadpath/cli/mcp-config-write"
import { personWords } from "@loadpath/contracts"
import type { AgentClientAnswer, AgentClientStatus } from "@loadpath/contracts/desktop"
import { Result } from "effect"

/*
 * Main's side of the Connect your agent dialog, over `loadpath mcp setup`'s planner: which agents
 * are on this computer and whether their config starts Loadpath, Connect (an entry that starts this
 * app's bundled connector) and Disconnect (the entry removed), and the repair at launch of entries
 * that name a connector that is gone or another copy of the app. Only Loadpath's own entry is ever
 * written; the planner keeps everything else, checks it, and backs the file up first.
 */

export interface Connections {
  /** Home, platform and environment: tests and an agent driving the app pass a scratch home. */
  readonly machine: Machine
  /** What Connect writes: this app's connector (`<resources>/cli/loadpath mcp`). */
  readonly launch: Launch
  /**
   * Why that connector will be gone once the app quits (an AppImage, the portable .exe:
   * command-link.ts transientLocation), so nothing may name it; null when it stays.
   */
  readonly transient: string | null
}

type Exists = (path: string) => boolean

/** A program Node runs a script with: the script is what must be there. */
const NODE_RE = /^node(\.exe)?$/i
/** cmd, which runs a Windows app's batch file (packaging/src/cli-launcher.ts commandFor). */
const CMD_RE = /^cmd(\.exe)?$/i
/** Another Loadpath app's bundled connector: macOS, Linux and Windows layouts. */
const BUNDLED_RE = /(?:\.app\/Contents\/Resources|[\\/]resources)[\\/]cli[\\/]loadpath(?:\.cmd)?$/i

/**
 * The program an entry really starts, and its arguments: through `cmd /d /c <file>`, the file.
 * On Windows every entry starts cmd, so cmd alone says nothing about which connector it is.
 */
const unwrap = (launch: Launch): Launch => {
  if (!CMD_RE.test(basename(launch.command))) return launch
  const at = launch.args.findIndex((a) => a.toLowerCase() === "/c")
  const file = at < 0 ? undefined : launch.args[at + 1]
  return file === undefined ? launch : { command: file, args: launch.args.slice(at + 2) }
}

/**
 * Why a Loadpath entry needs repair: the connector it names is gone, or it is another copy of the
 * app's (a disk image, a download that was moved); null when it is this app's or works on its own
 * (`loadpath` on PATH, a checkout's script that is there).
 */
const staleness = (wrapped: Launch, current: Launch, exists: Exists): "gone" | "other" | null => {
  const entry = unwrap(wrapped)
  if (entry.command === unwrap(current).command) return null
  const script = entry.args[0]
  if (NODE_RE.test(basename(entry.command)) && script !== undefined && isAbsolute(script))
    return exists(script) ? null : "gone"
  if (!isAbsolute(entry.command)) return null
  if (!exists(entry.command)) return "gone"
  return BUNDLED_RE.test(entry.command) ? "other" : null
}

const statusOf = (c: Connections, client: Client, exists: Exists): AgentClientStatus => {
  const info = CLIENT_INFO[client]
  const base = {
    client,
    label: info.label,
    found: clientFound(client, c.machine, exists),
  }
  const entry = installedLaunch(client, c.machine)
  if (Result.isFailure(entry))
    return { ...base, state: "unreadable", problem: personWords(entry.failure) }
  if (entry.success === null) return { ...base, state: "none", problem: null }
  const broken = staleness(entry.success, c.launch, exists) === "gone"
  return { ...base, state: broken ? "broken" : "connected", problem: null }
}

export const clientStatuses = (
  c: Connections,
  exists: Exists = existsSync,
): readonly AgentClientStatus[] => CLIENTS.map((client) => statusOf(c, client, exists))

const answer = (c: Connections, ok: boolean, said: string): AgentClientAnswer => ({
  clients: clientStatuses(c),
  ok,
  said: personWords(said),
})

/** Connect: the agent's config starts this app's connector; other servers are kept. */
export const connectClient = (c: Connections, client: Client): AgentClientAnswer => {
  if (c.transient !== null) return answer(c, false, c.transient)
  const planned = planSetup(client, c.launch, c.machine)
  if (Result.isFailure(planned)) return answer(c, false, planned.failure.message)
  const applied = applyPlan(planned.success)
  if (Result.isFailure(applied)) return answer(c, false, applied.failure.message)
  const { label, restart } = planned.success
  return answer(
    c,
    true,
    planned.success.action === "unchanged" ? `${label} already starts Loadpath.` : restart,
  )
}

/** Disconnect: Loadpath's entry is removed from the agent's config; other servers are kept. */
export const disconnectClient = (c: Connections, client: Client): AgentClientAnswer => {
  const planned = planRemove(client, c.machine)
  if (Result.isFailure(planned)) return answer(c, false, planned.failure.message)
  const applied = applyPlan(planned.success)
  if (Result.isFailure(applied)) return answer(c, false, applied.failure.message)
  return answer(c, true, `${planned.success.label} no longer starts Loadpath in its next session.`)
}

/** The entry's own flags after `mcp` (`--wait 100`) on this app's connector. */
const repairedLaunch = (entry: Launch, current: Launch): Launch => {
  const at = entry.args.indexOf("mcp")
  const own = current.args.indexOf("mcp")
  return at < 0 || own < 0
    ? current
    : { command: current.command, args: [...current.args.slice(0, own), ...entry.args.slice(at)] }
}

/**
 * At launch: every Loadpath entry that names a connector that is gone or another copy of the app
 * now names this app's. A sentence for each, for the app to say; files it cannot read, and
 * entries that work, are left alone.
 */
export const repairClients = (
  c: Connections,
  log: (line: string) => void = () => undefined,
  exists: Exists = existsSync,
): readonly string[] =>
  CLIENTS.flatMap((client) => {
    if (c.transient !== null) return []
    const entry = installedLaunch(client, c.machine)
    if (Result.isFailure(entry) || entry.success === null) return []
    const why = staleness(entry.success, c.launch, exists)
    if (why === null) return []
    const planned = planSetup(client, repairedLaunch(entry.success, c.launch), c.machine)
    if (Result.isFailure(planned) || Result.isFailure(applyPlan(planned.success))) return []
    const was =
      why === "gone"
        ? "its Loadpath entry named a connector that is gone"
        : "its Loadpath entry named another copy of the app"
    log(`${client} started ${entry.success.command}`)
    return [`${planned.success.label}: ${was}; it now starts this app's.`]
  })
