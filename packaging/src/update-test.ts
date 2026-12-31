/*
 * Prove an installed Loadpath updates itself, from one commit's app to another's, without GitHub:
 *
 *   node packaging/src/update-test.ts build --dir <folder> --from v0.1.17 --to <commit>
 *   node packaging/src/update-test.ts run --dir <folder>
 *
 * build  checks out each commit in <folder> and makes its signed app (heavy: run it under
 *        scripts/heavy.sh), with another name and id than Loadpath's, updating from a port of its
 *        own on this computer. Nothing is notarised: Squirrel.Mac checks only the signature.
 * run    serves the newer app and starts the older one, opens studies in tabs, moves and resizes
 *        the window, presses Install and then Restart, and once the newer app is in its place
 *        starts that with the same folders: it must be the new version, let an agent in, and show
 *        the same tabs in a window of the same size and place. Exits 0 when all of that held. It stops everything it started, however it ends, and removes what it made
 *        outside <folder>, with the launchd job Squirrel made for the test app.
 *
 * Nothing shows on the person's screen, and nothing here reaches their Loadpath: each app is a
 * hidden test copy on a port of its own (isolated-cli.ts), and its real buttons are pressed through
 * Chromium's debugging port. Versions before 0.1.16 do not know --test-copy, and Squirrel passes no
 * argument, so every version is also built apart (buildApart): the only changes to its code.
 *
 * Squirrel opens the new version itself, with the person's real HOME: it would find their agents'
 * configs and projects. Two guards stop that. A sentinel, a copy of the newer app, holds the
 * single-instance lock of the folder such a launch would use, so it quits before it reads
 * anything; and a watch kills any copy of the test app that this script did not start.
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process"
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { type Page, chromium } from "playwright-core"
import { type TestCopy, freePort, ownPort, testCopy } from "./isolated-cli.ts"
import { agentAnswer } from "./open-app.ts"
import { IDENTITY_ENV, chooseSigning } from "./signing.ts"
import { processesIn } from "./smoke.ts"

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const NAME = "LoadpathUpdateTest"
const APP_ID = "dev.loadpath.update-test"
/** The launchd job Squirrel.Mac submits to install an update. It outlives the app, idle. */
const SHIPIT_JOB = `${APP_ID}.ShipIt`
const BUNDLE = `${NAME}.app`
/** Between two looks at the processes: soon enough to catch a relaunch, without a busy loop. */
const WATCH_MS = 300
/** How long Squirrel has to open the new version, before run does. */
const RELAUNCH_MS = 20_000

/** How long the app has for one thing a person would wait for. */
const STEP_MS = 30_000
/** How long the update has to download, be checked by Squirrel and be offered. */
const DOWNLOAD_MS = 120_000
/** How long Squirrel has to put the new version in place once the app has quit. */
const INSTALL_MS = 120_000

const executable = (app: string) => join(app, "Contents", "MacOS", NAME)

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** What macOS and Squirrel keep for the test app in the person's Library, whatever its HOME is. */
export const testAppFolders = (home: string): readonly string[] =>
  [
    ["Application Support", NAME],
    ["Caches", APP_ID],
    ["Caches", SHIPIT_JOB],
    ["HTTPStorages", APP_ID],
    ["Logs", NAME],
    ["Preferences", `${APP_ID}.plist`],
    ["Saved Application State", `${APP_ID}.savedState`],
  ].map((parts) => join(home, "Library", ...parts))

/** The test app's own launchd job in a `launchctl list` listing (PID, status, label), or null. */
export const leftJob = (listing: string): string | null =>
  listing.split("\n").some((line) => line.split("\t")[2] === SHIPIT_JOB) ? SHIPIT_JOB : null

const currentJob = (): string | null =>
  leftJob(execFileSync("launchctl", ["list"], { encoding: "utf8" }))

/** The copies of the app at `program` running in a `ps` listing that are not in `ours`. */
export const strayCopies = (
  listing: string,
  program: string,
  ours: ReadonlySet<number>,
): readonly number[] =>
  processesIn(listing, program)
    .filter((p) => p.command.startsWith(program) && !ours.has(p.pid))
    .map((p) => p.pid)

/** The contracts module's text with `port` as the port the app and its connector use for agents. */
export const withAgentPort = (contracts: string, port: number): string => {
  const line = /^export const AGENT_PORT = \d+$/gm
  if (contracts.match(line)?.length !== 1)
    throw new Error("This version does not name its port as AGENT_PORT: it cannot be tested apart.")
  return contracts.replace(line, `export const AGENT_PORT = ${port}`)
}

/** The app's main module, off the screen however it is started (apps/desktop/src/test-copy.ts). */
export const withHiddenStart = (main: string): string => `import "./hidden-start.ts"\n${main}`

const HIDDEN_START = `import { BrowserWindow, app, dialog } from "electron"
import { keepApart } from "./test-copy.ts"
keepApart({ app, BrowserWindow, dialog }, { shown: false }, console.warn)
`

const edit = (file: string, change: (text: string) => string) =>
  writeFileSync(file, change(readFileSync(file, "utf8")))

/** Change a version's checkout so its app takes `agentPort` and stays off the screen by itself. */
const buildApart = (source: string, agentPort: number) => {
  edit(join(source, "packages", "contracts", "src", "desktop.ts"), (text) =>
    withAgentPort(text, agentPort),
  )
  const desktop = join(source, "apps", "desktop", "src")
  edit(join(desktop, "main.ts"), withHiddenStart)
  writeFileSync(join(desktop, "hidden-start.ts"), HIDDEN_START)
  copyFileSync(join(REPO, "apps", "desktop", "src", "test-copy.ts"), join(desktop, "test-copy.ts"))
}

const build = async (dir: string, commits: { readonly old: string; readonly new: string }) => {
  mkdirSync(dir, { recursive: true })
  const signing = chooseSigning(true, process.env)
  if (signing.kind !== "developer-id") throw new Error("The update test needs a signed build.")
  const port = await freePort()
  writeFileSync(join(dir, "port"), String(port))
  const agentPort = await freePort()
  writeFileSync(join(dir, "agent-port"), String(agentPort))
  for (const [which, commit] of Object.entries(commits)) {
    const source = join(dir, `source-${which}`)
    const run = (command: string, args: readonly string[], cwd = source) =>
      execFileSync(command, args, {
        cwd,
        stdio: "inherit",
        env: { ...process.env, [IDENTITY_ENV]: signing.identity },
      })
    // A checkout of its own has no signing.local.json, so nothing here is notarised.
    run("git", ["worktree", "add", "--detach", source, commit], REPO)
    buildApart(source, agentPort)
    run("bun", ["install", "--frozen-lockfile"])
    run("cp", ["-cR", join(REPO, "packaging", "build"), join(source, "packaging", "build")])
    run("node", [
      join(source, "apps", "desktop", "scripts", "dist.ts"),
      "--release",
      "--arm64",
      `--update-server=http://127.0.0.1:${port}/`,
      `-c.directories.output=${join(dir, which)}`,
      `-c.appId=${APP_ID}`,
      `-c.productName=${NAME}`,
      `-c.extraMetadata.productName=${NAME}`,
      // Never in the Dock, not even while Squirrel's own launch of it starts and quits.
      "-c.mac.extendInfo.LSUIElement=true",
    ])
    run("git", ["worktree", "remove", "--force", source], REPO)
  }
}

/** Serve the files of `folder` on `port`, from this process. */
const serve = (folder: string, port: number) => {
  const server = createServer((request, response) => {
    const file = join(folder, basename(new URL(request.url ?? "/", "http://localhost").pathname))
    const found = existsSync(file) && statSync(file).isFile()
    console.warn(`${request.method} ${basename(file)}: ${found ? 200 : 404}`)
    response.writeHead(found ? 200 : 404, found ? { "Content-Length": statSync(file).size } : {})
    if (found) createReadStream(file).pipe(response)
    else response.end()
  })
  return new Promise<typeof server>((done, fail) => {
    server.once("error", fail)
    server.listen(port, "127.0.0.1", () => done(server))
  })
}

const versionOf = (app: string): string | null => {
  try {
    return execFileSync(
      "/usr/bin/plutil",
      [
        "-extract",
        "CFBundleShortVersionString",
        "raw",
        "-o",
        "-",
        join(app, "Contents", "Info.plist"),
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim()
  } catch {
    // Squirrel is swapping the app at this moment.
    return null
  }
}

const isRunning = (child: ChildProcess) => child.exitCode === null && child.signalCode === null

/** The page of the hidden app whose debugging port is `port`. */
const pageOf = async (port: number): Promise<Page> => {
  const deadline = Date.now() + STEP_MS
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      const page = browser.contexts()[0]?.pages()[0]
      if (page === undefined) throw new Error("The app opened no page.")
      page.setDefaultTimeout(STEP_MS)
      // The app offers to connect agents once, over whatever is open: close it, as a person would.
      const offer = page.getByRole("dialog", { name: "Connect your agent" })
      await page.addLocatorHandler(offer, () =>
        offer.getByRole("button", { name: "Close" }).click(),
      )
      return page
    } catch (error) {
      if (Date.now() > deadline) throw error
      await sleep(WATCH_MS)
    }
  }
}

/** The study tabs as a person sees them, left to right, the one shown in brackets. */
const tabsOf = async (page: Page): Promise<string> => {
  const tabs = await page.getByRole("tablist", { name: "Study tabs" }).getByRole("tab").all()
  const names = await Promise.all(
    tabs.map(async (tab) => {
      const name = (await tab.getAttribute("aria-label")) ?? ""
      return (await tab.getAttribute("aria-selected")) === "true" ? `[${name}]` : name
    }),
  )
  return names.join(", ")
}

/** Wait until `read` gives `wanted`; throws what it gives instead, as `what`. */
const waitUntil = async (
  what: string,
  read: () => Promise<string>,
  wanted: string,
  within = STEP_MS,
) => {
  const deadline = Date.now() + within
  for (;;) {
    const now = await read()
    if (now === wanted) return
    if (Date.now() >= deadline) throw new Error(`${what} ${now}, not ${wanted}.`)
    await sleep(WATCH_MS)
  }
}

const waitForTabs = (page: Page, wanted: string) =>
  waitUntil("The tabs are", () => tabsOf(page), wanted)

/** What reading and moving a page's window needs of Playwright's Page. */
interface WindowPage {
  evaluate(script: string): Promise<unknown>
}

/** Where the old app's window is left: not where a first launch opens, and on any screen. */
const MOVED = { width: 1010, height: 690, x: 130, y: 110 } as const
export const MOVED_TO = `${MOVED.width}x${MOVED.height} at ${MOVED.x},${MOVED.y}`

export const waitForPlace = (page: WindowPage, wanted: string, within?: number) =>
  waitUntil(
    "The window is",
    async () =>
      String(await page.evaluate("`${outerWidth}x${outerHeight} at ${screenX},${screenY}`")),
    wanted,
    within,
  )

/** Resize and move the window, as a person dragging it would. */
export const moveWindow = async (page: WindowPage, within?: number) => {
  await page.evaluate(
    `window.resizeTo(${MOVED.width}, ${MOVED.height}); window.moveTo(${MOVED.x}, ${MOVED.y})`,
  )
  await waitForPlace(page, MOVED_TO, within)
}

const TABS = "l-bracket, [robot-arm-link], Projects"

/** Two studies and an empty tab, the middle one shown. */
const openTabs = async (page: Page) => {
  await page.getByRole("button", { name: "L-bracket" }).click()
  await waitForTabs(page, "[l-bracket]")
  await page.getByRole("button", { name: "New tab" }).click()
  await page.getByRole("button", { name: "Open a sample" }).click()
  await page.getByRole("menuitem", { name: /robot arm/i }).click()
  await waitForTabs(page, "l-bracket, [robot-arm-link]")
  await page.getByRole("button", { name: "New tab" }).click()
  await waitForTabs(page, "l-bracket, robot-arm-link, [Projects]")
  await page.getByRole("tab", { name: "robot-arm-link" }).click()
  await waitForTabs(page, TABS)
}

const installUpdate = async (page: Page) => {
  await page.getByRole("button", { name: "Update available" }).click()
  await page.getByRole("button", { name: "Install", exact: true }).click()
  const ready = page.getByRole("button", { name: "Restart to update" })
  await ready.waitFor({ timeout: DOWNLOAD_MS })
  const restart = page.getByRole("button", { name: "Restart", exact: true })
  if (!(await restart.isVisible())) await ready.click()
  await restart.click()
}

const run = async (dir: string) => {
  const port = await ownPort(Number(readFileSync(join(dir, "port"), "utf8")))
  if (port === null) throw new Error("The port the apps were built for is in use: build again.")
  const builtPort = await ownPort(Number(readFileSync(join(dir, "agent-port"), "utf8")))
  if (builtPort === null)
    throw new Error("The agent port the apps were built with is in use: build again.")
  const left = testAppFolders(homedir()).filter((path) => existsSync(path))
  if (left.length > 0)
    throw new Error(`An earlier test left these; look, then delete them:\n${left.join("\n")}`)
  const earlier = currentJob()
  if (earlier !== null)
    throw new Error(`An earlier test left a launchd job; remove it: launchctl remove ${earlier}`)

  const work = join(dir, "run")
  rmSync(work, { recursive: true, force: true })
  const installed = join(work, "installed", BUNDLE)
  const guard = join(work, "sentinel", BUNDLE)
  for (const [app, version] of [
    [installed, "old"],
    [guard, "new"],
  ] as const) {
    mkdirSync(dirname(app), { recursive: true })
    execFileSync("cp", ["-cR", join(dir, version, "mac-arm64", BUNDLE), app])
  }
  const wanted = versionOf(join(dir, "new", "mac-arm64", BUNDLE))

  const children: ChildProcess[] = []
  const ours = new Set<number>()
  const start = (name: string, copy: TestCopy, debugPort?: number) => {
    const debug = debugPort === undefined ? [] : [`--remote-debugging-port=${debugPort}`]
    const log = openSync(join(work, `${name}.log`), "w")
    const child = spawn(copy.file, [...copy.args, ...debug], {
      env: copy.env,
      stdio: ["ignore", log, log],
    })
    children.push(child)
    if (child.pid !== undefined) ours.add(child.pid)
    console.warn(
      `${name}: PID ${String(child.pid)}, agent port ${copy.port}, log ${join(work, `${name}.log`)}`,
    )
    return child
  }

  const stop = new AbortController()
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop.abort())
  const stopped = new Promise<never>((_, fail) =>
    stop.signal.addEventListener("abort", () => fail(new Error("Stopped."))),
  )
  const relaunched = new Set<number>()
  const watch = setInterval(() => {
    const listing = execFileSync("ps", ["-axo", "pid=,args="], { encoding: "utf8" })
    for (const pid of strayCopies(listing, executable(installed), ours)) {
      process.kill(pid, "SIGKILL")
      relaunched.add(pid)
      console.warn(`killed PID ${pid}: Squirrel opened the new version`)
    }
  }, WATCH_MS)
  const server = await serve(join(dir, "new"), port)
  console.warn(`server: PID ${process.pid}, port ${port}`)

  const update = async () => {
    // The folder a launch without our variables uses: this copy holds its lock.
    const [unnamed] = testAppFolders(homedir())
    const sentinel = join(work, "s")
    start("sentinel", testCopy(executable(guard), sentinel, await freePort(), process.env, unnamed))
    // Both versions, one after the other, with the same folders.
    const app = testCopy(executable(installed), join(work, "a"), await freePort(), process.env)
    const before = await freePort()
    const old = start("old", app, before)
    console.warn(`old app: version ${String(versionOf(installed))}, to become ${String(wanted)}`)
    const page = await pageOf(before)
    await openTabs(page)
    await moveWindow(page)
    console.warn(`old app: tabs ${TABS}, window ${MOVED_TO}`)
    await installUpdate(page)

    const deadline = Date.now() + INSTALL_MS
    while (isRunning(old) || versionOf(installed) !== wanted) {
      if (Date.now() > deadline) throw new Error("Squirrel did not replace the app.")
      await sleep(WATCH_MS)
    }
    console.warn(`replaced: ${String(wanted)} is installed`)
    const replacedAt = Date.now()
    while (relaunched.size === 0 && Date.now() - replacedAt < RELAUNCH_MS) await sleep(WATCH_MS)
    execFileSync("codesign", ["--verify", "--deep", "--strict", installed])

    const after = await freePort()
    start("updated", app, after)
    const updated = await pageOf(after)
    await waitForTabs(updated, TABS)
    await waitForPlace(updated, MOVED_TO)
    const { update: running } = await agentAnswer(app)
    if (running?.running !== wanted)
      throw new Error(`The updated app says it is ${String(running?.running)}.`)
    console.warn(
      `pass: ${wanted} runs, lets an agent in on port ${app.port}, and shows ${TABS} in a window ${MOVED_TO}`,
    )
  }

  try {
    await Promise.race([update(), stopped])
  } finally {
    clearInterval(watch)
    for (const child of children) if (isRunning(child)) child.kill("SIGTERM")
    for (let i = 0; i < 50 && children.some(isRunning); i++) await sleep(200)
    for (const child of children) if (isRunning(child)) child.kill("SIGKILL")
    server.closeAllConnections()
    server.close()
    const job = currentJob()
    if (job !== null) execFileSync("launchctl", ["remove", job])
    // Through macOS, which would write its own copy of the deleted file back. None: it says so.
    spawnSync("defaults", ["delete", APP_ID], { stdio: "ignore" })
    for (const path of testAppFolders(homedir())) rmSync(path, { recursive: true, force: true })
    console.warn("stopped: every process ended; the test app's folders and launchd job are gone")
  }
}

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { dir: { type: "string" }, from: { type: "string" }, to: { type: "string" } },
  })
  const [command] = positionals
  const { dir, from, to } = values
  if (dir !== undefined && command === "build" && from !== undefined && to !== undefined)
    return build(resolve(dir), { old: from, new: to })
  if (dir !== undefined && command === "run") return run(realpathSync(dir))
  throw new Error(
    "Usage: update-test.ts build --dir <folder> --from <commit> --to <commit> | run --dir <folder>",
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main()
  // A page whose app has gone keeps its connection open.
  process.exit()
}
