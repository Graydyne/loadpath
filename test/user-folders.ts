import { readFileSync, readdirSync } from "node:fs"
// oxlint-disable-next-line no-restricted-imports -- the account's real home folder, never its name
import { userInfo } from "node:os"
import { dirname, join } from "node:path"
import { currentOs } from "../packaging/src/os.ts"
import { cliTokenDir, desktopTokenDir } from "../apps/server/src/agent-token.ts"

/*
 * Tests never touch the real Loadpath folders (~/.loadpath and the desktop app's userData). The
 * root vitest config points LOADPATH_HOME and LOADPATH_USER_DATA at a temp folder for every
 * worker and every process a test starts (test/isolate-user-folders.ts). The global setup then compares
 * the real folders before and after the run (`auditUserFolders`) and fails the run on any token
 * file or socket a test left there, or took from or wrote over for a server that is still running.
 */

/** The real folders, from the account's home: HOME and the LOADPATH_* overrides do not apply. */
export const realUserFolders = (): readonly string[] => {
  const home = userInfo().homedir
  return [cliTokenDir({}, home), desktopTokenDir(currentOs(), {}, home)]
}

/**
 * The socket folders in the short folder the OS keeps for the real user, where a token folder's own
 * path is too long for a socket (packaging/src/os.ts). It is outside every temp folder, so a server
 * a test kills would leave its socket there for good.
 */
export const shortSocketFolders = (): readonly string[] => {
  const endpoint = currentOs().agentEndpoint(`/${"x".repeat(200)}`, 1)
  if (endpoint.kind !== "socket") return []
  const parent = dirname(endpoint.dir)
  return list(parent)
    .filter((name) => /^loadpath-[0-9a-f]{16}$/.test(name))
    .map((name) => join(parent, name))
}

/** A token file's owner and token, or a socket (no owner), keyed by path. */
type FolderEntry =
  | { readonly kind: "token"; readonly pid: number; readonly token: string }
  | { readonly kind: "socket"; readonly port: number }

export type FolderState = ReadonlyMap<string, FolderEntry>

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The token files and agent sockets in `dirs` now. */
export const readUserFolders = (dirs: readonly string[]): FolderState => {
  const state = new Map<string, FolderEntry>()
  for (const dir of dirs) {
    for (const name of list(dir).filter((n) => /^agent-token-\d+$/.test(n))) {
      const path = join(dir, name)
      try {
        const entry: unknown = JSON.parse(readFileSync(path, "utf8"))
        const pid = typeof entry === "object" && entry !== null ? Reflect.get(entry, "pid") : 0
        const token = typeof entry === "object" && entry !== null ? Reflect.get(entry, "token") : ""
        state.set(path, {
          kind: "token",
          pid: typeof pid === "number" ? pid : 0,
          token: typeof token === "string" ? token : "",
        })
      } catch {
        state.set(path, { kind: "token", pid: 0, token: "" })
      }
    }
    for (const name of list(join(dir, "ipc"))) {
      const port = /^(\d+)\.sock$/.exec(name)?.[1]
      if (port !== undefined)
        state.set(join(dir, "ipc", name), { kind: "socket", port: Number(port) })
    }
  }
  return state
}

/**
 * What the test run did to the real folders. A real server may start or stop during the run, so
 * only changes no running server explains count: a token file left by a process that is gone, a
 * socket with no running server's token beside it, and a running server's token file removed or
 * rewritten.
 */
export const auditUserFolders = (
  before: FolderState,
  after: FolderState,
  alive: (pid: number) => boolean,
): string[] => {
  const findings: string[] = []
  const liveTokenFor = (socketPath: string, port: number) =>
    [...after].some(
      ([path, e]) =>
        e.kind === "token" &&
        alive(e.pid) &&
        path === join(socketPath, "..", "..", `agent-token-${port}`),
    )
  for (const [path, entry] of after) {
    if (before.has(path)) continue
    if (entry.kind === "token" && !alive(entry.pid))
      findings.push(`${path} was written during the tests by process ${entry.pid}, now gone.`)
    if (entry.kind === "socket" && !liveTokenFor(path, entry.port))
      findings.push(`${path} was left during the tests, with no running server's token beside it.`)
  }
  for (const [path, entry] of before) {
    if (entry.kind !== "token" || !alive(entry.pid)) continue
    const now = after.get(path)
    if (now === undefined)
      findings.push(`${path}, of running process ${entry.pid}, was removed during the tests.`)
    // The server itself may write a new token (Reconnect Agents); another process may not.
    else if (now.kind === "token" && now.pid !== entry.pid)
      findings.push(
        `${path}, of running process ${entry.pid}, was overwritten during the tests by process ${now.pid}.`,
      )
  }
  return findings
}

export const isAlive = (pid: number): boolean => {
  if (pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM"
  }
}
