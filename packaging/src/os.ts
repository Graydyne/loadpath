/*
 * Every difference between the operating systems Loadpath runs on, in one place. Nothing else
 * reads `process.platform` (oxlint's no-restricted-properties enforces it): callers take an `Os`
 * and tests pass `osFor("win32", fakes)` to run the Windows branches on any machine.
 */
import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, lstatSync, statSync } from "node:fs"
import { freemem, totalmem } from "node:os"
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

/**
 * Where a server hands its agent token to a client of the same user, with no file: a Unix socket
 * in a folder only the user may enter (macOS, Linux), or a named pipe (Windows).
 */
export type AgentEndpoint =
  | { readonly kind: "socket"; readonly dir: string; readonly path: string }
  | { readonly kind: "pipe"; readonly path: string }
  /** No folder has a path short enough for a socket: clients read the token file alone. */
  | { readonly kind: "none"; readonly why: string }

/** A process with a listening socket. */
export interface ListeningProcess {
  readonly pid: number
  readonly command: string
}

/**
 * How to measure the memory a process group holds: a program to run and how to read what it
 * printed (bytes, or null when the group is gone or the program said nothing usable).
 */
export interface FootprintProbe {
  readonly file: string
  readonly args: readonly string[]
  readonly parse: (output: string) => number | null
}

/** What an `Os` does to the machine; tests replace it. */
export interface OsEffects {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly run: (file: string, args: readonly string[]) => RunResult
  readonly kill: (pid: number, signal: NodeJS.Signals) => void
  readonly chmod: (path: string, mode: number) => void
  /** Permission bits of a file (POSIX). */
  readonly mode: (path: string) => number
  /** This user's numeric id; null on Windows. */
  readonly uid: () => number | null
  /** Whether `path` is a folder (no link) that this user owns and no other may enter. */
  readonly ownedPrivately: (path: string) => boolean
  /** Bytes of physical memory. */
  readonly totalmem: () => number
  /** Bytes of physical memory the OS calls free. */
  readonly freemem: () => number
  /**
   * Start a program that outlives this process (an app), its output ignored: null once it
   * started, else why it could not.
   */
  readonly startDetached: (
    file: string,
    env: Readonly<Record<string, string | undefined>>,
  ) => Promise<string | null>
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
  /** The token endpoint of the agent server on `port` whose token folder is `dir`. */
  readonly agentEndpoint: (dir: string, port: number) => AgentEndpoint
  /** The process listening on TCP `port`, or null when none or the OS will not say. */
  readonly listeningProcess: (port: number) => ListeningProcess | null
  /**
   * How to measure the memory of the process group `pid` leads, counting what resident size
   * leaves out. macOS: phys_footprint (`footprint`), which counts compressed and swapped pages.
   * Linux: VmRSS + VmSwap. Windows: the process's private bytes (pagefile-backed included).
   */
  readonly footprintProbe: (pid: number) => FootprintProbe
  /** Bytes of physical memory. */
  readonly totalMemory: () => number
  /** Start a program that outlives this process: null once it started, else why not. */
  readonly startDetached: OsEffects["startDetached"]
  /**
   * Bytes of physical memory a new program can take without the machine swapping, or null when
   * the OS will not say. macOS: the memory-status level (memory_pressure's "free percentage") of
   * physical memory, which counts reclaimable cache that vm_stat's free pages leave out.
   */
  readonly availableMemory: () => number | null
  /**
   * Where LLVM's OpenMP runtime (libomp) keeps a registration file per process, named for its pid.
   * macOS: /tmp. Linux: /dev/shm, or /tmp without it. Windows keeps it in an environment variable.
   */
  readonly openMpRegistryDirs: readonly string[]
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
  uid: () => process.getuid?.() ?? null,
  ownedPrivately: (path) => {
    try {
      const info = lstatSync(path)
      return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0
    } catch {
      return false
    }
  },
  totalmem,
  freemem,
  startDetached: (file, env) =>
    new Promise((done) => {
      const child = spawn(file, [], { detached: true, stdio: "ignore", env: { ...env } })
      child.once("error", (error) => done(error.message))
      child.once("spawn", () => {
        child.unref()
        done(null)
      })
    }),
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

/** `lsof -Fpc` output: a `p<pid>` line, then a `c<command>` line. */
const lsofProcess = (output: string): ListeningProcess | null => {
  const pid = /^p(\d+)$/m.exec(output)?.[1]
  const command = /^c(.+)$/m.exec(output)?.[1]
  return pid === undefined || command === undefined ? null : { pid: Number(pid), command }
}

/** The PID `netstat -ano` lists as LISTENING on `port`. */
const netstatPid = (output: string, port: number): number | null => {
  for (const line of output.split(/\r?\n/)) {
    const [proto, local, , state, pid] = line.trim().split(/\s+/)
    if (
      proto === "TCP" &&
      local?.endsWith(`:${port}`) &&
      state === "LISTENING" &&
      pid !== undefined
    )
      return Number(pid)
  }
  return null
}

const sum = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0)

/** `footprint -f bytes` output: one `phys_footprint: N B` line per process. */
const footprintBytes = (output: string): number | null =>
  sum([...output.matchAll(/^\s*phys_footprint: (\d+) B$/gm)].map((m) => Number(m[1])))

/** /proc/<pid>/status of each process: resident and swapped kB. */
const procStatusBytes = (output: string): number | null =>
  sum([...output.matchAll(/^Vm(?:RSS|Swap):\s+(\d+) kB$/gm)].map((m) => 1024 * Number(m[1])))

/** The members of process group $1, then a command over them (POSIX sh). */
const overGroup = (pid: number, perProcess: string): FootprintProbe["args"] => [
  "-c",
  `for p in $(pgrep -g "$1"); do ${perProcess}; done`,
  "sh",
  String(pid),
]

const darwinFootprint = (pid: number): FootprintProbe => ({
  file: "/bin/sh",
  args: [
    "-c",
    'pids=$(pgrep -g "$1" | sed "s/^/-p /"); [ -n "$pids" ] && footprint -f bytes --noCategories $pids',
    "sh",
    String(pid),
  ],
  parse: footprintBytes,
})

const linuxFootprint = (pid: number): FootprintProbe => ({
  file: "/bin/sh",
  args: overGroup(pid, 'cat "/proc/$p/status" 2>/dev/null'),
  parse: procStatusBytes,
})

/** The bytes a Unix socket's path may have: sockaddr_un's sun_path, less its closing NUL. */
const SOCKET_PATH_MAX = { darwin: 103, linux: 107 } as const

const folderId = (dir: string) => createHash("sha256").update(dir).digest("hex").slice(0, 16)

/**
 * The short folder the OS makes for this user alone: macOS's per-user cache (from the system, not
 * $TMPDIR, which an agent's environment may lack or change), Linux's /run/user/<uid>. Null when
 * it is not there or anyone else may enter it: never /tmp.
 */
const userFolder = (name: "darwin" | "linux", fx: OsEffects): string | null => {
  const asked = name === "darwin" ? fx.run("getconf", ["DARWIN_USER_CACHE_DIR"]) : null
  const dir = asked === null ? `/run/user/${String(fx.uid())}` : asked.output.trim()
  return (asked === null || asked.status === 0) && dir.startsWith("/") && fx.ownedPrivately(dir)
    ? dir
    : null
}

/** The socket beside the token file, or in the user's short folder when its path would not fit. */
const socketFor = (
  name: "darwin" | "linux",
  fx: OsEffects,
  dir: string,
  port: number,
): AgentEndpoint => {
  const most = SOCKET_PATH_MAX[name]
  const socketIn = (folder: string) => {
    const path = posix.join(folder, `${port}.sock`)
    return Buffer.byteLength(path) <= most ? ({ kind: "socket", dir: folder, path } as const) : null
  }
  const beside = socketIn(posix.join(dir, "ipc"))
  if (beside !== null) return beside
  const own = userFolder(name, fx)
  return (
    (own === null
      ? null
      : socketIn(posix.join(own, `loadpath-${folderId(posix.resolve(dir))}`))) ?? {
      kind: "none",
      why: `a socket under ${dir} would have a path over ${most} bytes, and this user has no private short folder`,
    }
  )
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
  agentEndpoint: (dir, port) => socketFor(name, fx, dir, port),
  listeningProcess: (port) => {
    const r = fx.run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"])
    return r.status === 0 ? lsofProcess(r.output) : null
  },
  footprintProbe: name === "darwin" ? darwinFootprint : linuxFootprint,
  totalMemory: fx.totalmem,
  startDetached: fx.startDetached,
  openMpRegistryDirs: name === "darwin" ? ["/tmp"] : ["/dev/shm", "/tmp"],
  availableMemory: () => {
    if (name === "darwin") {
      const r = fx.run("sysctl", ["-n", "kern.memorystatus_level"])
      const percent = Number(r.output.trim())
      return r.status === 0 && r.output.trim() !== "" && percent >= 0 && percent <= 100
        ? (percent / 100) * fx.totalmem()
        : null
    }
    const r = fx.run("cat", ["/proc/meminfo"])
    const kb = /^MemAvailable:\s+(\d+) kB$/m.exec(r.output)?.[1]
    return r.status === 0 && kb !== undefined ? 1024 * Number(kb) : null
  },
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
    // Pipes share one machine-wide namespace: the folder's hash keeps users and folders apart.
    agentEndpoint: (dir, port) => {
      return { kind: "pipe", path: `\\\\.\\pipe\\loadpath-${folderId(dir.toLowerCase())}-${port}` }
    },
    listeningProcess: (port) => {
      const listed = fx.run("netstat", ["-ano", "-p", "TCP"])
      const pid = listed.status === 0 ? netstatPid(listed.output, port) : null
      if (pid === null) return null
      const task = fx.run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"])
      const command = /^"([^"]+)"/.exec(task.output.trim())?.[1]
      return { pid, command: task.status === 0 && command !== undefined ? command : "unknown" }
    },
    footprintProbe: (pid) => ({
      file: "powershell",
      args: ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).PrivateMemorySize64`],
      parse: (output) => (/^\d+$/.test(output.trim()) ? Number(output.trim()) : null),
    }),
    totalMemory: fx.totalmem,
    startDetached: fx.startDetached,
    // Windows' free physical memory is what it can hand out without paging (AvailPhys).
    availableMemory: () => fx.freemem(),
    openMpRegistryDirs: [],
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
