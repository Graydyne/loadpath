/*
 * Prove an installed Loadpath works, through its own `loadpath` command only:
 *
 *   node packaging/src/smoke.ts --cli <the app's loadpath> --platform <p> [--app <executable>]
 *                               [--wine] [--report <file.json>]
 *
 * Node runs this test, never the app: the app's command runs with the app's own executable. The
 * work happens in a folder whose path has spaces and accented letters ("Loadpath smoke/Pièce
 * José"), so every path the app is handed, writes and reads back goes through that. No network is
 * needed (container.ts runs it with none).
 *
 *  version   `loadpath --version` is the release's version
 *  doctor    the bundled ccx, gmsh and Python are found and run
 *  <sample>  each shipped sample solves to its pinned verdict (benchmarks/sample-verdicts.json),
 *            with the platform's fastest bundled solver, and is saved as a study
 *  report    `loadpath report` writes the HTML report of the saved L-bracket study
 *  mcp       `loadpath mcp` (headless) lists its tools, opens the saved study and solves it to the
 *            same pin
 *  cancel    Ctrl-C during a solve stops the run, and every ccx, gmsh and Python it started
 *  leftovers no process from the app's tools is still running at the end
 *  window    (--app) the app opens its window and draws it (under xvfb-run, no sandbox: a
 *            container has no user namespaces for Chromium's)
 *
 * --wine runs a Windows app's command (loadpath.cmd) under Wine: paths go to it as Z:\...
 * Under Wine there is no Ctrl-C to send to a Windows process tree, so cancel is not run there
 * (packaging/PLATFORMS.md lists it for a real Windows PC).
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { currentOsName } from "./os.ts"
import { type Platform, parsePlatform } from "./platform.ts"
import { bundledSolvers } from "./solvers.ts"

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

interface Check {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
}

/** A sample the CLI solved and saved, and what it gave. */
interface Saved {
  readonly study: string
  readonly pin: SamplePin
  readonly sf: number
  readonly vm: number
}

/** Two runs of one study on one machine agree to the printed digits. */
const SAME_RUN = 1e-6

interface SamplePin {
  readonly sample: string
  readonly setup: readonly unknown[]
  readonly safetyFactor: number
  readonly vonMises: number
}

/** How to start the app's command, and how a path on this machine reads to it. */
export interface Cli {
  readonly command: string
  readonly prefix: readonly string[]
  readonly path: (local: string) => string
}

/** Wine's Z: drive is the Linux root. */
export const winePath = (local: string): string => `Z:${local.replaceAll("/", "\\")}`

/** Where the app's command runs: here, under Wine, or on Windows itself. */
export type Host = "posix" | "wine" | "windows"

/** A Windows batch file runs through cmd (no program starts one without a shell). */
export const cliFor = (launcher: string, host: Host): Cli =>
  host === "wine"
    ? { command: "wine", prefix: ["cmd", "/d", "/c", winePath(launcher)], path: winePath }
    : host === "windows"
      ? { command: "cmd", prefix: ["/d", "/c", launcher], path: (p) => p }
      : { command: launcher, prefix: [], path: (p) => p }

/** Within `relative` of the pin. */
export const near = (value: number | undefined, pin: number, relative: number): boolean =>
  value !== undefined && Number.isFinite(value) && Math.abs(value - pin) <= relative * Math.abs(pin)

/** "<pid> <command line>" lines whose command line holds `marker`, case aside. */
export const processesIn = (
  listing: string,
  marker: string,
): readonly { readonly pid: number; readonly command: string }[] =>
  listing.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line)
    return m?.[1] !== undefined && m[2]?.toLowerCase().includes(marker.toLowerCase()) === true
      ? [{ pid: Number(m[1]), command: m[2] }]
      : []
  })

/** Every process as "<pid> <command line>": `ps` (macOS, Linux, Wine's), or Windows' CIM. */
const listProcesses = (host: Host): string =>
  host === "windows"
    ? (spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }',
        ],
        { encoding: "utf8" },
      ).stdout ?? "")
    : (spawnSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" }).stdout ?? "")

/** Where to look for the tools' processes, and what their command lines hold. */
interface Watch {
  readonly host: Host
  readonly marker: string
}

/** The tools' processes running now, this test and its shell left out. */
const toolProcesses = (watch: Watch) =>
  processesIn(listProcesses(watch.host), watch.marker).filter(
    (p) => !p.command.includes("smoke.ts"),
  )

interface Ran {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

const runCli = (cli: Cli, args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): Ran => {
  const r = spawnSync(cli.command, [...cli.prefix, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 1_800_000,
    maxBuffer: 256 << 20,
  })
  return {
    status: r.status,
    stdout: r.stdout ?? "",
    stderr: `${r.stderr ?? ""}${r.error === undefined ? "" : r.error.message}`,
  }
}

const tail = (s: string) => s.trim().split("\n").slice(-4).join(" | ").slice(-600)

const jsonOf = (s: string): unknown => {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

interface Summary {
  readonly peaks?: {
    readonly safetyFactor?: { readonly min?: number }
    readonly vonMises?: { readonly value?: number }
  }
  readonly run?: { readonly toolchain?: { readonly linearSolver?: string | null } }
}

const verdictLine = (summary: Summary | undefined, pin: SamplePin) => {
  const sf = summary?.peaks?.safetyFactor?.min
  const vm = summary?.peaks?.vonMises?.value
  const solver = summary?.run?.toolchain?.linearSolver ?? "none"
  return {
    sf,
    vm,
    solver,
    text:
      `safety factor ${sf?.toFixed(4) ?? "missing"} (pinned ${pin.safetyFactor}), ` +
      `von Mises ${vm?.toFixed(2) ?? "missing"} MPa (pinned ${pin.vonMises}), solved with ${solver}`,
  }
}

/** A JSON-RPC conversation with `loadpath mcp` over its stdin and stdout. */
const mcpSession = (child: ChildProcess) => {
  let buffer = ""
  const waiting = new Map<number, (message: Record<string, unknown>) => void>()
  child.stdout?.setEncoding("utf8")
  child.stdout?.on("data", (chunk: string) => {
    buffer += chunk
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at).trim()
      buffer = buffer.slice(at + 1)
      const message = jsonOf(line) as Record<string, unknown> | null
      const id = message?.["id"]
      if (typeof id === "number") waiting.get(id)?.(message ?? {})
    }
  })
  let next = 1
  const send = (message: Record<string, unknown>) =>
    child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
  return {
    request: (method: string, params: unknown, timeoutMs = 1_800_000) =>
      new Promise<Record<string, unknown>>((done, fail) => {
        const id = next++
        const timer = setTimeout(() => fail(new Error(`${method} timed out`)), timeoutMs)
        waiting.set(id, (m) => {
          clearTimeout(timer)
          done(m)
        })
        send({ id, method, params })
      }),
    notify: (method: string) => send({ method }),
  }
}

const toolText = (reply: Record<string, unknown>): string => {
  const result = reply["result"] as { content?: { text?: string }[] } | undefined
  return (result?.content ?? []).map((c) => c.text ?? "").join("\n")
}

const mcpCheck = async (
  cli: Cli,
  env: NodeJS.ProcessEnv,
  cwd: string,
  saved: Saved,
): Promise<Check> => {
  // Headless: a session inside the command itself, never a running app (the person's, maybe).
  const child = spawn(cli.command, [...cli.prefix, "mcp", "--headless"], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  })
  let stderr = ""
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (c: string) => {
    stderr += c
  })
  const mcp = mcpSession(child)
  try {
    const init = await mcp.request(
      "initialize",
      {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "loadpath-smoke", version: "1" },
      },
      300_000,
    )
    if (init["result"] === undefined)
      return { name: "mcp", ok: false, detail: JSON.stringify(init).slice(0, 400) }
    mcp.notify("notifications/initialized")
    const listed = await mcp.request("tools/list", {})
    const tools = (
      (listed["result"] as { tools?: { name: string }[] } | undefined)?.tools ?? []
    ).map((t) => t.name)
    const missing = ["study_open", "study_run", "results_summary", "study_cancel"].filter(
      (t) => !tools.includes(t),
    )
    if (missing.length > 0)
      return {
        name: "mcp",
        ok: false,
        detail: `${tools.length} tools, missing ${missing.join(", ")}`,
      }
    const opened = await mcp.request("tools/call", {
      name: "study_open",
      arguments: { path: cli.path(saved.study) },
    })
    if ((opened["result"] as { isError?: boolean } | undefined)?.isError === true)
      return { name: "mcp", ok: false, detail: `study_open: ${toolText(opened).slice(0, 400)}` }
    const ran = await mcp.request("tools/call", {
      name: "study_run",
      arguments: { format: "json" },
    })
    const parsed = jsonOf(toolText(ran)) as { summary?: Summary } & Summary
    const v = verdictLine(parsed.summary ?? parsed, saved.pin)
    // The same study, mesh and solver on the same machine: MCP must give what the CLI gave.
    const ok = near(v.sf, saved.sf, SAME_RUN) && near(v.vm, saved.vm, SAME_RUN)
    return {
      name: "mcp",
      ok,
      detail: ok
        ? `${tools.length} tools; opened the saved ${saved.pin.sample} study by its path and solved it to the CLI's result: ${v.text}`
        : `study_run: ${toolText(ran).slice(0, 600)}`,
    }
  } catch (error) {
    return {
      name: "mcp",
      ok: false,
      detail: `${error instanceof Error ? error.message : String(error)}: ${tail(stderr)}`,
    }
  } finally {
    child.stdin.end()
    await new Promise((done) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL")
        done(null)
      }, 30_000)
      child.on("exit", () => {
        clearTimeout(timer)
        done(null)
      })
    })
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Ctrl-C while the tools run: the CLI stops, and so does every tool process it started. */
const cancelCheck = async (
  cli: Cli,
  env: NodeJS.ProcessEnv,
  cwd: string,
  script: string,
  watch: Watch,
): Promise<Check> => {
  const child = spawn(cli.command, [...cli.prefix, "run", cli.path(script), "--json"], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  child.stdout.on("data", (c: Buffer) => (output += c.toString("utf8")))
  child.stderr.on("data", (c: Buffer) => (output += c.toString("utf8")))
  const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)))
  let seen: readonly { pid: number; command: string }[] = []
  const deadline = Date.now() + 600_000
  while (Date.now() < deadline && seen.length === 0 && child.exitCode === null) {
    await sleep(250)
    seen = toolProcesses(watch)
  }
  if (seen.length === 0) {
    child.kill("SIGKILL")
    return { name: "cancel", ok: false, detail: `no tool process started: ${tail(output)}` }
  }
  const tool = seen
    .map((p) => p.command.split(" ").find((part) => part.includes(watch.marker)) ?? p.command)
    .map((path) => path.split(/[\\/]/).pop())
    .join(", ")
  child.kill("SIGINT")
  const code = await Promise.race([exited, sleep(120_000).then(() => "timeout" as const)])
  if (code === "timeout") {
    child.kill("SIGKILL")
    return { name: "cancel", ok: false, detail: `still running 120 s after Ctrl-C during ${tool}` }
  }
  await sleep(2_000)
  const left = toolProcesses(watch)
  return {
    name: "cancel",
    ok: code !== 0 && left.length === 0,
    detail:
      left.length === 0
        ? `Ctrl-C during ${tool}: exit ${String(code)}, no tool process left (${tail(output)})`
        : `left running: ${left.map((p) => `${p.pid} ${p.command}`).join("; ")}`,
  }
}

/**
 * Whether this x86-64 Linux is QEMU's user-mode emulation on another CPU: /proc/cpuinfo is then
 * the host's, which has no x86 "flags" line.
 */
export const emulatedX64 = (cpuinfo: string): boolean => !/^flags\s*:/m.test(cpuinfo)

const EMULATED_WINDOW =
  "not verified: Chromium's renderer does not start under QEMU user-mode emulation (it finds its process not single-threaded); needs a Linux PC"

/** The app opens its window and draws it into a screenshot, then quits (launch.ts smoke mode). */
const windowCheck = (app: string, scratch: string): Check => {
  if (existsSync("/proc/cpuinfo") && emulatedX64(readFileSync("/proc/cpuinfo", "utf8")))
    return { name: "window", ok: false, detail: EMULATED_WINDOW }
  const shot = join(scratch, "window.png")
  // Root in a container: Chromium's sandbox off (a person's desktop needs no switch).
  const r = spawnSync("xvfb-run", ["-a", app, "--no-sandbox", "--disable-gpu"], {
    env: {
      ...process.env,
      ELECTRON_DISABLE_SANDBOX: "1",
      LOADPATH_SCREENSHOT: shot,
      LOADPATH_USER_DATA: join(scratch, "user data"),
      LOADPATH_STUDY_DIR: join(scratch, "studies"),
    },
    encoding: "utf8",
    timeout: 300_000,
  })
  const drew = existsSync(shot) && statSync(shot).size > 0
  return {
    name: "window",
    ok: drew,
    detail: drew
      ? `the window opened and drew (${statSync(shot).size} bytes)`
      : `no window: exit ${String(r.status)} ${tail(`${r.stdout}${r.stderr}${r.error?.message ?? ""}`)}`,
  }
}

const smoke = async (options: {
  readonly cli: Cli
  readonly platform: Platform
  readonly app: string | null
  readonly cancel: boolean
  /** Part of every tool process's command line: the app's tools folder. */
  readonly watch: Watch
}): Promise<Check[]> => {
  const { cli } = options
  const checks: Check[] = []
  const root = mkdtempSync(join(tmpdir(), "loadpath-smoke-"))
  const scratch = join(root, "Loadpath smoke", "Pièce José")
  mkdirSync(scratch, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(root, "home été"),
    LOADPATH_USER_DATA: join(scratch, "user data"),
  }
  mkdirSync(env["HOME"] ?? "", { recursive: true })
  try {
    const expected = (
      JSON.parse(readFileSync(join(REPO, "apps", "desktop", "package.json"), "utf8")) as {
        version: string
      }
    ).version
    const version = runCli(cli, ["--version"], env, scratch)
    checks.push({
      name: "version",
      ok: version.stdout.trim() === expected,
      detail: `${version.stdout.trim() || tail(version.stderr)} (release ${expected})`,
    })

    const doctor = runCli(cli, ["doctor", "--json"], env, scratch)
    const found = (
      jsonOf(doctor.stdout) as { checks?: { id: string; status: string; message: string }[] } | null
    )?.checks
    const tools = ["ccx", "gmsh", "python"].map((id) => found?.find((c) => c.id === id))
    checks.push({
      name: "doctor",
      ok: tools.every((c) => c?.status === "pass"),
      detail:
        found === undefined
          ? tail(`${doctor.stdout}${doctor.stderr}`)
          : tools
              .map(
                (c, i) =>
                  `${["ccx", "gmsh", "python"][i]}: ${c?.status ?? "missing"} ${c?.message ?? ""}`,
              )
              .join("; "),
    })

    const pins = JSON.parse(
      readFileSync(join(REPO, "benchmarks", "sample-verdicts.json"), "utf8"),
    ) as {
      tolerance: { relative: number }
      samples: SamplePin[]
    }
    const tolerance = pins.tolerance.relative
    const fastest = bundledSolvers(options.platform)[0] ?? "none"
    const studies = new Map<string, Saved>()
    for (const pin of pins.samples) {
      const script = join(scratch, `${pin.sample} script.json`)
      const study = join(scratch, `${pin.sample} étude.loadpath.json`)
      writeFileSync(
        script,
        JSON.stringify([
          { cmd: "study.sample", name: pin.sample },
          ...pin.setup,
          { cmd: "study.run" },
        ]),
      )
      const ran = runCli(
        cli,
        ["run", cli.path(script), "--json", "--out", cli.path(study)],
        env,
        scratch,
      )
      const parsed = jsonOf(ran.stdout) as { summary?: Summary } | null
      const v = verdictLine(parsed?.summary, pin)
      const ok =
        near(v.sf, pin.safetyFactor, tolerance) &&
        near(v.vm, pin.vonMises, tolerance) &&
        v.solver === fastest &&
        existsSync(study)
      // The report and MCP checks need a saved, solved study, whether or not it met its pin.
      if (parsed !== null && v.sf !== undefined && existsSync(study))
        studies.set(pin.sample, { study, pin, sf: v.sf, vm: v.vm ?? Number.NaN })
      checks.push({
        name: pin.sample,
        ok,
        detail:
          parsed === null
            ? `exit ${String(ran.status)}: ${tail(ran.stderr)}`
            : `${v.text} (expected ${fastest})`,
      })
    }

    const bracket = studies.get("l-bracket")
    if (bracket === undefined) {
      checks.push({ name: "report", ok: false, detail: "not run: the L-bracket did not solve" })
      checks.push({ name: "mcp", ok: false, detail: "not run: the L-bracket did not solve" })
    } else {
      const html = join(scratch, "rapport été.html")
      const r = runCli(
        cli,
        ["report", cli.path(bracket.study), "--out", cli.path(html), "--json"],
        env,
        scratch,
      )
      const size = existsSync(html) ? statSync(html).size : 0
      checks.push({
        name: "report",
        ok: r.status === 0 && size > 10_000,
        detail:
          size > 0
            ? `${html}: ${size} bytes`
            : `no report: exit ${String(r.status)} ${tail(`${r.stdout}${r.stderr}`)}`,
      })
      checks.push(await mcpCheck(cli, env, scratch, bracket))
    }

    if (options.cancel) {
      const robot = pins.samples.find((p) => p.sample === "robot-arm-link")
      const script = join(scratch, "cancel script.json")
      // A fine mesh, so the tools are still busy when Ctrl-C comes.
      writeFileSync(
        script,
        JSON.stringify([
          { cmd: "study.sample", name: "robot-arm-link" },
          ...(robot?.setup ?? []),
          { cmd: "mesh.set", size: "fine" },
          { cmd: "study.run" },
        ]),
      )
      checks.push(await cancelCheck(cli, env, scratch, script, options.watch))
    }
    {
      const left = toolProcesses(options.watch)
      checks.push({
        name: "leftovers",
        ok: left.length === 0,
        detail:
          left.length === 0
            ? "no tool process is running"
            : left.map((p) => `${p.pid} ${p.command}`).join("; "),
      })
    }
    if (options.app !== null) checks.push(windowCheck(options.app, scratch))
    return checks
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const main = async () => {
  const { values } = parseArgs({
    options: {
      cli: { type: "string" },
      platform: { type: "string" },
      app: { type: "string" },
      wine: { type: "boolean", default: false },
      report: { type: "string" },
      tools: { type: "string" },
    },
  })
  const platform = parsePlatform(values.platform ?? "")
  if (values.cli === undefined || platform === null)
    throw new Error(
      "Usage: smoke.ts --cli <loadpath> --platform <p> [--app <exe>] [--wine] [--report <file>] [--tools <dir>]",
    )
  const host: Host = values.wine ? "wine" : currentOsName() === "win32" ? "windows" : "posix"
  const cli = cliFor(values.cli, host)
  // The launcher is <resources>/cli/loadpath(.cmd): the tools are <resources>/tools, unless
  // --tools names them (a source checkout's .tools). Under Wine, `ps` shows the tools by their
  // Windows paths (C:\users\...\resources\tools\...).
  const real =
    host === "posix"
      ? spawnSync("readlink", ["-f", values.cli], { encoding: "utf8" }).stdout.trim() || values.cli
      : values.cli
  const marker =
    values.tools ??
    (host === "wine" ? "\\resources\\tools\\" : join(dirname(dirname(real)), "tools"))
  const checks = await smoke({
    cli,
    platform,
    app: values.app ?? null,
    // Node cannot send a Windows console program Ctrl-C (WINDOWS-TEST.md checks Stop by hand);
    // Wine turns the signal into one.
    cancel: host !== "windows",
    watch: { host, marker },
  })
  for (const c of checks)
    console.warn(`${c.ok ? "pass" : "FAIL"}  ${c.name.padEnd(15)} ${c.detail}`)
  if (values.report !== undefined) {
    mkdirSync(dirname(values.report), { recursive: true })
    writeFileSync(
      values.report,
      `${JSON.stringify({ platform, wine: values.wine, checks }, null, 2)}\n`,
    )
  }
  // Exit now: a timer or pipe of a check that already ended must not hold the test open.
  process.exit(checks.every((c) => c.ok) ? 0 : 1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
