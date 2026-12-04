/*
 * Every difference between the operating systems Loadpath runs on, in one place. Nothing else
 * reads `process.platform` (oxlint's no-restricted-properties enforces it): callers take an `Os`
 * and tests pass `osFor("win32", fakes)` to run the Windows branches on any machine.
 */
import { execFileSync } from "node:child_process"
import { chmodSync, statSync } from "node:fs"
import { posix, win32 } from "node:path"

export type OsName = "darwin" | "linux" | "win32"

/** The signals that ask a host to stop. Windows has no SIGTERM; Ctrl+Break is SIGBREAK. */
export type StopSignal = "SIGINT" | "SIGTERM" | "SIGHUP" | "SIGBREAK"

/** Whether a file is private to the current user, and the command that makes it so. */
export type Privacy =
  | { readonly private: true }
  | { readonly private: false; readonly detail: string; readonly fix: string }

/** A program run to completion: its exit status and what it printed. */
export interface RunResult {
  readonly status: number | null
  readonly output: string
}

/** What an `Os` does to the machine; tests replace it. */
export interface OsEffects {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly run: (file: string, args: readonly string[]) => RunResult
  readonly kill: (pid: number, signal: NodeJS.Signals) => void
  readonly chmod: (path: string, mode: number) => void
  /** Permission bits of a file (POSIX). */
  readonly mode: (path: string) => number
}

export interface Os {
  readonly name: OsName
  readonly windows: boolean
  /** Path joining and parsing for this OS (`node:path`'s win32 or posix). */
  readonly path: typeof posix
  /** The folders of a PATH variable, in order. */
  readonly searchPath: (env: Readonly<Record<string, string | undefined>>) => readonly string[]
  readonly stopSignals: readonly StopSignal[]
  /**
   * Kill a process and every process it started, now. Synchronous, so it can run in an exit
   * handler. POSIX: SIGKILL to the process group the child leads (tools are spawned detached).
   * Windows: `taskkill /T /F`, the same tree kill Effect's spawner uses.
   */
  readonly killTree: (pid: number) => void
  /**
   * Make a file readable and writable by the current user only; throws when that fails.
   * POSIX: mode 0600. Windows: an ACL with inheritance removed and one entry, the user (icacls).
   */
  readonly restrictToUser: (path: string) => void
  readonly privacy: (path: string) => Privacy
  /** The smallest environment a process starts in (Windows needs SystemRoot). */
  readonly bareEnv: () => Record<string, string>
  /** Whether a file needs the executable bit to run (Windows runs any .exe). */
  readonly needsExecBit: boolean
}

const realEffects = (): OsEffects => ({
  env: process.env,
  run: (file, args) => {
    try {
      const output = execFileSync(file, [...args], {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      })
      return { status: 0, output }
    } catch (error) {
      const e = error as { status?: number | null; stdout?: string; stderr?: string }
      return { status: e.status ?? null, output: `${e.stdout ?? ""}${e.stderr ?? ""}` }
    }
  },
  kill: (pid, signal) => process.kill(pid, signal),
  chmod: chmodSync,
  mode: (path) => statSync(path).mode & 0o777,
})

const ignoreGone = (kill: () => void): void => {
  try {
    kill()
  } catch {
    // Already gone (ESRCH): nothing to kill.
  }
}

/** The account icacls names: `DOMAIN\user` (a local account's domain is the computer name). */
export const windowsAccount = (env: Readonly<Record<string, string | undefined>>): string => {
  const user = env["USERNAME"]
  if (user === undefined || user === "") throw new Error("USERNAME is not set.")
  const domain = env["USERDOMAIN"]
  return domain === undefined || domain === "" ? user : `${domain}\\${user}`
}

/**
 * The principals of each access entry `icacls <path>` printed. The first line is the path
 * followed by the first entry; the others are indented; a blank line ends the list.
 */
export const icaclsPrincipals = (output: string, path: string): string[] => {
  const entries: string[] = []
  for (const [i, raw] of output.split(/\r?\n/).entries()) {
    const line = i === 0 && raw.startsWith(path) ? raw.slice(path.length) : raw
    if (line.trim() === "") break
    const colon = line.indexOf(":(")
    if (colon > 0) entries.push(line.slice(0, colon).trim())
  }
  return entries
}

const posixOs = (name: "darwin" | "linux", fx: OsEffects): Os => ({
  name,
  windows: false,
  path: posix,
  searchPath: (env) => (env["PATH"] ?? "").split(":").filter((dir) => dir !== ""),
  stopSignals: ["SIGINT", "SIGTERM", "SIGHUP"],
  killTree: (pid) => ignoreGone(() => fx.kill(-pid, "SIGKILL")),
  restrictToUser: (path) => fx.chmod(path, 0o600),
  privacy: (path) => {
    const mode = fx.mode(path)
    return (mode & 0o077) === 0
      ? { private: true }
      : {
          private: false,
          detail: `other users can read it (mode ${mode.toString(8)})`,
          fix: `chmod 600 ${path}`,
        }
  },
  bareEnv: () => ({}),
  needsExecBit: true,
})

const windowsOs = (fx: OsEffects): Os => {
  const grant = (path: string) =>
    `icacls "${path}" /inheritance:r /grant:r "${windowsAccount(fx.env)}:F"`
  return {
    name: "win32",
    windows: true,
    path: win32,
    // Windows environment names are case-insensitive; a copied env may spell it "Path".
    searchPath: (env) =>
      (env["PATH"] ?? env["Path"] ?? "").split(";").filter((dir) => dir.trim() !== ""),
    // SIGHUP is the console window closing; SIGTERM is never delivered on Windows.
    stopSignals: ["SIGINT", "SIGBREAK", "SIGHUP"],
    killTree: (pid) => {
      fx.run("taskkill", ["/pid", String(pid), "/T", "/F"])
    },
    restrictToUser: (path) => {
      const account = windowsAccount(fx.env)
      const r = fx.run("icacls", [path, "/inheritance:r", "/grant:r", `${account}:F`])
      if (r.status !== 0) throw new Error(`icacls could not restrict ${path}: ${r.output.trim()}`)
    },
    privacy: (path) => {
      const r = fx.run("icacls", [path])
      if (r.status !== 0) {
        return { private: false, detail: `icacls failed: ${r.output.trim()}`, fix: grant(path) }
      }
      const account = windowsAccount(fx.env).toLowerCase()
      const others = icaclsPrincipals(r.output, path).filter((p) => p.toLowerCase() !== account)
      return others.length === 0
        ? { private: true }
        : { private: false, detail: `${others.join(", ")} can read it`, fix: grant(path) }
    },
    bareEnv: () => ({ SystemRoot: fx.env["SystemRoot"] ?? "C:\\Windows" }),
    needsExecBit: false,
  }
}

/** The OS named `name`, acting through `effects` (the real machine by default). */
export const osFor = (name: OsName, effects: Partial<OsEffects> = {}): Os => {
  const fx = { ...realEffects(), ...effects }
  return name === "win32" ? windowsOs(fx) : posixOs(name, fx)
}

/** This machine's OS name. Other POSIX systems behave like Linux here. */
export const currentOsName = (): OsName =>
  process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux"

let current: Os | null = null

/** The OS this process runs on. */
export const currentOs = (): Os => {
  current ??= osFor(currentOsName())
  return current
}
