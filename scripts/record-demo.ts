#!/usr/bin/env node
// Record Loadpath demos with an agent at the controls: an agent drives the app through its own
// agent channel (`loadpath mcp --connect`) while headless Chrome records the web app (the agent's
// cursor, tree edits, runs, verdicts); then demo-cut.ts shortens the waiting (every sped-up
// stretch shows its speed, "8×", in the corner) and writes <out>.mp4, a poster <out>.png and,
// with --gif, <out>.gif. The video is the app alone: no caption, no terminal.
//
//   The README's real run, driven by an agent working live (e.g. a Claude Code subagent):
//     node scripts/record-demo.ts --agent external --work <dir>        (then, alongside:)
//     node scripts/demo-agent.ts --work <dir>          (or any agent following demo-protocol.ts)
//   The same, played from a steps file:
//     node scripts/record-demo.ts --steps scripts/demo-agent-steps.json --out docs/images/real-run
//   The feature tour, every scripts/demo-tour/*.json, one take at a time, into docs/images/tour/:
//     node scripts/record-demo.ts --tour [--only fixtures,loads] [--out-dir docs/images/tour]
//   Re-cut a kept take; check the app opens:
//     node scripts/record-demo.ts --reedit <work dir> --out <path> [--seconds 25] [--gif]
//     node scripts/record-demo.ts --smoke [--work <dir>]
//
// Options: --themes dark,light (default: both for the real run, dark for the tour), --seconds
// (default: the steps file's, else 25), --timeout <minutes> (default 15), --gif.
//
// Needs ffmpeg on PATH, Google Chrome, and Playwright's video encoder
// (`node node_modules/playwright-core/cli.js install ffmpeg`).
//
// What a take does, all on ports the OS picks so it never touches a server you already run:
//   1. Copies examples/*.step into a fresh study folder and starts `loadpath serve` there, with
//      LOADPATH_HOME in a temp folder (token and recovery files stay out of ~/.loadpath).
//   2. Starts Vite in this process without file watching or HMR, so edits made while it records
//      cannot reload the page mid-take.
//   3. Opens the app once per theme in headless Chrome at 1280×800, device scale 2, recording.
//   4. Writes <work>/connection.json (the port and the token file's path, never the token), starts
//      the agent (--steps) or waits for one (--agent external), clicks for the person when the
//      agent asks (person-<n>.json), and waits for <work>/done, up to --timeout minutes.
//   5. Records 4 s more and cuts (demo-cut.ts). The prelude of a steps file is cut away.
//
// --work keeps the raw recordings, timeline.json, agent-events.jsonl and the logs (default: a temp
// folder, printed at the start). Only processes this script started are stopped, by their PID.
import { type ChildProcess, spawn } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs"
import { createWriteStream, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { createServer as createNetServer } from "node:net"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { type BrowserContext, type Page, chromium } from "playwright-core"
import {
  type Mark,
  type Theme,
  type Timeline,
  THEMES,
  VIEWPORT,
  agentMarks,
  cut,
  parseTimeline,
} from "./demo-cut.ts"
import {
  type Connection,
  CONNECTION_FILE,
  DONE_FILE,
  EVENTS_FILE,
  field,
  parseAgentSteps,
  personDone,
  personRequest,
  stringField,
} from "./demo-protocol.ts"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
/** How long the take keeps rolling after the agent is done, so the verdict and camera settle. */
const TAIL_S = 4
const TOUR_DIR = join(ROOT, "scripts/demo-tour")
/** README GIFs: the real run stays under 5 MB like the hero; tour clips play inline, so they stay small. */
const REAL_RUN_GIF = { width: 960, maxBytes: 5 * 1024 * 1024 }
const TOUR_GIF = { width: 720, maxBytes: 2.5 * 1024 * 1024 }

const { values: opts } = parseArgs({
  options: {
    agent: { type: "string" },
    steps: { type: "string" },
    out: { type: "string" },
    work: { type: "string" },
    themes: { type: "string" },
    seconds: { type: "string" },
    timeout: { type: "string", default: "15" },
    gif: { type: "boolean", default: false },
    tour: { type: "boolean", default: false },
    only: { type: "string" },
    "out-dir": { type: "string", default: join(ROOT, "docs/images/tour") },
    reedit: { type: "string" },
    smoke: { type: "boolean", default: false },
  },
})
const log = (text: string) => process.stdout.write(`${text}\n`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const parseThemes = (raw: string): Theme[] =>
  raw.split(",").map((t) => {
    const theme = THEMES.find((x) => x === t.trim())
    if (theme === undefined) throw new Error(`--themes: expected dark and/or light, got "${t}"`)
    return theme
  })

// ── Processes ─────────────────────────────────────────────────────────────────────────────────

const started: ChildProcess[] = []
/** Stop what this script started, by PID, and nothing else. */
const stopStarted = () => {
  for (const child of started) {
    if (child.exitCode === null && child.signalCode === null && child.pid !== undefined)
      process.kill(child.pid, "SIGTERM")
  }
}
process.on("exit", stopStarted)
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    stopStarted()
    process.exit(130)
  })

const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createNetServer()
    s.once("error", no)
    s.listen(0, "127.0.0.1", () => {
      const address = s.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      s.close(() => ok(port))
    })
  })

// ── Tour: one take per steps file, each in its own process, one at a time ────────────────────

if (opts.tour) {
  const only = opts.only?.split(",").map((s) => s.trim())
  const files = readdirSync(TOUR_DIR)
    .filter(
      (f) => f.endsWith(".json") && (only === undefined || only.includes(basename(f, ".json"))),
    )
    .toSorted()
  const failed: string[] = []
  for (const file of files) {
    const name = basename(file, ".json")
    log(`\n── tour: ${name}`)
    const args = [
      fileURLToPath(import.meta.url),
      "--steps",
      join(TOUR_DIR, file),
      "--out",
      join(resolve(opts["out-dir"]), name),
      "--gif",
      "--themes",
      opts.themes ?? "dark",
      "--timeout",
      opts.timeout,
      ...(opts.work === undefined ? [] : ["--work", join(resolve(opts.work), name)]),
      ...(opts.seconds === undefined ? [] : ["--seconds", opts.seconds]),
    ]
    const take = spawn(process.execPath, args, { stdio: "inherit" })
    started.push(take)
    const code = await new Promise<number | null>((ok) => take.on("exit", ok))
    if (code !== 0) failed.push(name)
  }
  log(failed.length === 0 ? "\ntour: all takes done" : `\ntour: failed: ${failed.join(", ")}`)
  process.exit(failed.length === 0 ? 0 : 1)
}

// ── One take ──────────────────────────────────────────────────────────────────────────────────

const stepsFile = opts.steps === undefined ? undefined : resolve(opts.steps)
const steps =
  stepsFile === undefined
    ? undefined
    : parseAgentSteps(JSON.parse(readFileSync(stepsFile, "utf8")), stepsFile)
const isTourClip = stepsFile?.startsWith(TOUR_DIR) === true
const themes = parseThemes(opts.themes ?? (isTourClip ? "dark" : "dark,light"))
const seconds = Number(opts.seconds ?? steps?.seconds ?? 25)
if (!(seconds > 3)) throw new Error(`--seconds must be a number above 3`)
const gif = opts.gif ? (isTourClip ? TOUR_GIF : REAL_RUN_GIF) : undefined
const out = resolve(opts.out ?? join(ROOT, "docs/images/real-run"))
const cutOptions = { out, themes, seconds, ...(gif === undefined ? {} : { gif }) }

if (opts.reedit !== undefined) {
  const work = resolve(opts.reedit)
  const file = join(work, "timeline.json")
  const timeline = parseTimeline(JSON.parse(readFileSync(file, "utf8")), file)
  // The agent's events are re-read, so the current pacing rules apply to old takes.
  const own = timeline.marks.filter(
    (m) => m.kind === "ready" || m.kind === "done" || m.kind === "stop",
  )
  const marks = [...own, ...agentMarks(work)].toSorted((x, y) => x.at - y.at)
  await cut({ ...timeline, marks }, work, cutOptions)
  process.exit(0)
}

if (!opts.smoke && (opts.agent === undefined) === (steps === undefined))
  throw new Error("Give --steps <file> (the script runs the agent) or --agent external, not both.")
if (opts.agent !== undefined && opts.agent !== "external")
  throw new Error(`--agent: only "external" is supported (or play a steps file with --steps)`)
const timeoutMs = Number(opts.timeout) * 60_000
if (!(timeoutMs > 0)) throw new Error(`--timeout must be a number of minutes above 0`)

const work = resolve(opts.work ?? mkdtempSync(join(tmpdir(), "loadpath-demo-")))
mkdirSync(work, { recursive: true })
for (const name of [CONNECTION_FILE, EVENTS_FILE, DONE_FILE])
  if (existsSync(join(work, name))) throw new Error(`${work} has a ${name} from an earlier take`)
log(`work folder: ${work}`)
const scratch = mkdtempSync(join(tmpdir(), "loadpath-demo-run-"))
const studyDir = join(scratch, "study")
const home = join(scratch, "home")
mkdirSync(home, { recursive: true })
cpSync(join(ROOT, "examples"), join(studyDir, "examples"), {
  recursive: true,
  filter: (src) => !src.endsWith(".py"),
})

/** Logs go to files in the work folder with the token in the page's link blanked out. */
const redact = (text: string) => text.replaceAll(/token=[0-9a-f]+/g, "token=<token>")
const logTo = (name: string) => {
  const stream = createWriteStream(join(work, name))
  return (chunk: Buffer) => stream.write(redact(chunk.toString()))
}

// 1. loadpath serve. The page's port is chosen first: --web prints the link that opens it.
const webPort = await freePort()
const serverPort = await freePort()
const serveLog = logTo("serve.log")
const server = spawn(
  process.execPath,
  [
    join(ROOT, "apps/cli/bin/loadpath.js"),
    "serve",
    "--workdir",
    studyDir,
    "--port",
    `${serverPort}`,
    "--web",
    `http://127.0.0.1:${webPort}`,
  ],
  { env: { ...process.env, LOADPATH_HOME: home }, stdio: ["ignore", "pipe", "pipe"] },
)
started.push(server)
server.stdout?.on("data", serveLog)
let said = ""
server.stderr?.on("data", (chunk: Buffer) => (said += chunk.toString()))
server.stderr?.on("data", serveLog)
// The agent connects with the token in this file; the page with the one in the link, as a person.
const tokenFile = join(home, `agent-token-${serverPort}`)
let appUrl: string | undefined
for (let i = 0; i < 300 && appUrl === undefined; i++) {
  if (server.exitCode !== null) throw new Error(`loadpath serve exited; see ${work}/serve.log`)
  appUrl = /Open the web app: (\S+)\s/.exec(said)?.[1]
  if (appUrl === undefined) await sleep(100)
}
if (appUrl === undefined)
  throw new Error(`loadpath serve printed no link in 30 s; see ${work}/serve.log`)
const pageUrl = appUrl
log(`loadpath serve: pid ${server.pid}, port ${serverPort}`)

// 2. Vite, in this process: no watcher and no HMR, so UI edits elsewhere cannot reload the take.
/** The slice of Vite's API used here (vite is a dependency of apps/web, not of the root). */
interface ViteApi {
  createServer(config: {
    root: string
    configFile: string
    server: { port: number; strictPort: boolean; host: string; hmr: boolean; watch: null }
    logLevel: "silent"
  }): Promise<{ listen(): Promise<unknown>; close(): Promise<void> }>
}
const webRoot = join(ROOT, "apps/web")
const vitePath = createRequire(join(webRoot, "package.json")).resolve("vite")
const isViteApi = (module: unknown): module is ViteApi =>
  typeof field(module, "createServer") === "function"
const vite: unknown = await import(vitePath)
if (!isViteApi(vite)) throw new Error(`${vitePath} has no createServer`)
const devServer = await vite.createServer({
  root: webRoot,
  configFile: join(webRoot, "vite.config.ts"),
  server: { port: webPort, strictPort: true, host: "127.0.0.1", hmr: false, watch: null },
  logLevel: "silent",
})
await devServer.listen()
log(`vite: port ${webPort}`)

// 3. Chrome, one recording per theme, all watching the same session.
const browser = await chromium.launch({ channel: "chrome", headless: true })
interface Recording {
  readonly theme: Theme
  readonly context: BrowserContext
  readonly page: Page
}
const open = async (theme: Theme): Promise<Recording> => {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: theme,
    reducedMotion: "no-preference",
    recordVideo: { dir: join(work, `raw-${theme}`), size: VIEWPORT },
  })
  // The theme is the UI store's persisted choice (zustand persist, key loadpath.ui).
  await context.addInitScript((t) => {
    localStorage.setItem("loadpath.ui", JSON.stringify({ state: { theme: t }, version: 3 }))
  }, theme)
  const page = await context.newPage()
  page.on("pageerror", (e) => log(`[${theme}] page error: ${redact(e.message)}`))
  page.on("console", (m) => {
    if (m.type() === "error") log(`[${theme}] console: ${redact(m.text()).slice(0, 300)}`)
  })
  await page.goto(pageUrl, { waitUntil: "load" }).catch((e: Error) => {
    throw new Error(redact(e.message))
  })
  return { theme, context, page }
}
const recordings = await Promise.all(themes.map(open))
// The workspace has rendered once #root has content; the empty state has no canvas yet.
await Promise.all(
  recordings.map((r) =>
    r.page.waitForFunction(
      () => (document.getElementById("root")?.childElementCount ?? 0) > 0,
      null,
      {
        timeout: 60_000,
      },
    ),
  ),
)
const marks: Mark[] = [{ at: Date.now(), kind: "ready" }]
await sleep(2500)
log(`app ready in ${themes.join(" and ")}`)
if (opts.smoke) {
  for (const r of recordings) await r.page.screenshot({ path: join(work, `smoke-${r.theme}.png`) })
  await browser.close()
  await devServer.close()
  log(`smoke screenshots in ${work}`)
  process.exit(0)
}

// 4. Hand over to the agent: the port and where the token is, never the token itself.
const connection: Connection = { port: serverPort, loadpathHome: home, tokenFile }
writeFileSync(join(work, CONNECTION_FILE), `${JSON.stringify(connection, null, 2)}\n`)
if (stepsFile === undefined) {
  log(`waiting for the agent: node scripts/demo-agent.ts --work ${work}`)
} else {
  const agentLog = logTo("agent.log")
  const agent = spawn(
    process.execPath,
    [join(ROOT, "scripts/demo-agent.ts"), "--work", work, "--steps", stepsFile],
    { stdio: ["ignore", "pipe", "pipe"] },
  )
  started.push(agent)
  agent.stdout.on("data", agentLog)
  agent.stderr.on("data", agentLog)
  log(`agent: pid ${agent.pid}, playing ${stepsFile}`)
}
// A person's click the agent asked for: made in the first recording (every window shows the same
// session, so one click is enough).
const person = recordings[0]?.page
let asked = 0
const deadline = Date.now() + timeoutMs
while (!existsSync(join(work, DONE_FILE)) && Date.now() < deadline) {
  if (person !== undefined && existsSync(join(work, personRequest(asked + 1)))) {
    asked += 1
    const request = join(work, personRequest(asked))
    const click = stringField(JSON.parse(readFileSync(request, "utf8")), "click", request)
    const answer = await person
      .locator(click)
      .first()
      .click({ timeout: 10_000 })
      .then(() => "ok")
      .catch((e: Error) => `click failed: ${e.message.split("\n")[0]}`)
    writeFileSync(join(work, personDone(asked)), answer)
  }
  await sleep(100)
}
const status = existsSync(join(work, DONE_FILE))
  ? readFileSync(join(work, DONE_FILE), "utf8").trim()
  : `no ${DONE_FILE} after ${opts.timeout} min`
marks.push({ at: Date.now(), kind: "done" })
log(`agent: ${status}`)
await sleep(TAIL_S * 1000)
marks.push({ at: Date.now(), kind: "stop" })

// 5. Stop the recordings, keep the take, cut it.
for (const r of recordings) await r.page.screenshot({ path: join(work, `last-${r.theme}.png`) })
const stoppedAt = Date.now()
await Promise.all(recordings.map((r) => r.context.close()))
const videos: Timeline["videos"] = {}
for (const r of recordings) {
  const file = await r.page.video()?.path()
  if (file !== undefined) videos[r.theme] = { file, stoppedAt }
}
await browser.close()
await devServer.close()
stopStarted()
const timeline: Timeline = { marks, videos }
writeFileSync(join(work, "timeline.json"), `${JSON.stringify(timeline, null, 2)}\n`)
// A failed take never replaces the media at --out; it stays in the work folder for --reedit.
if (status !== "ok") {
  log(`not cut: the agent ${status}. The take is kept in ${work}`)
  process.exit(1)
}
const all = [...marks, ...agentMarks(work)].toSorted((x, y) => x.at - y.at)
await cut({ marks: all, videos }, work, cutOptions)
log(`take kept in ${work}`)
process.exit(status === "ok" ? 0 : 1)
