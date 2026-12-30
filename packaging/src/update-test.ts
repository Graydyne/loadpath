/*
 * Prove an installed Loadpath updates itself, from one commit's app to another's, without GitHub:
 *
 *   node packaging/src/update-test.ts build --dir <folder> --from v0.1.13 --to v0.1.14
 *   node packaging/src/update-test.ts run --dir <folder>
 *
 * build  checks out each commit in <folder> and makes its signed app (heavy: run it under
 *        scripts/heavy.sh), with another name and id than Loadpath's, updating from a port of its
 *        own on this computer. Nothing is notarised: Squirrel.Mac checks only the signature.
 * run    serves the newer app and starts the older one. Press Install, then Restart to update, in
 *        its title bar. Once the newer app is in its place, run starts that with the same folders,
 *        so its tabs come back, and says "updated". Ctrl-C (or SIGTERM to the PID it prints, which
 *        is the server's own) stops everything it started and removes what it made outside
 *        <folder>, with the launchd job Squirrel made for the test app.
 *
 * Squirrel opens the new version itself, with the person's real HOME: it would find their agents'
 * configs and projects. Two guards stop that. A sentinel, a copy of the older app, holds the
 * single-instance lock of the folder such a launch would use, so it quits before it reads
 * anything; and a watch kills any copy of the test app that this script did not start.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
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
import { freePort, ownFolders, ownPort } from "./isolated-cli.ts"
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

const build = async (dir: string, commits: { readonly old: string; readonly new: string }) => {
  mkdirSync(dir, { recursive: true })
  const signing = chooseSigning(true, process.env)
  if (signing.kind !== "developer-id") throw new Error("The update test needs a signed build.")
  const port = await freePort()
  writeFileSync(join(dir, "port"), String(port))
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

const run = async (dir: string) => {
  const port = await ownPort(Number(readFileSync(join(dir, "port"), "utf8")))
  if (port === null) throw new Error("The port the apps were built for is in use: build again.")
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
  for (const app of [installed, guard]) {
    mkdirSync(dirname(app), { recursive: true })
    execFileSync("cp", ["-cR", join(dir, "old", "mac-arm64", BUNDLE), app])
  }
  const wanted = versionOf(join(dir, "new", "mac-arm64", BUNDLE))

  const children: ChildProcess[] = []
  const ours = new Set<number>()
  const start = (app: string, name: string, env: NodeJS.ProcessEnv) => {
    const log = openSync(join(work, `${name}.log`), "w")
    const child = spawn(executable(app), [], { env, stdio: ["ignore", log, log] })
    children.push(child)
    if (child.pid !== undefined) ours.add(child.pid)
    console.warn(`${name}: PID ${String(child.pid)}, log ${join(work, `${name}.log`)}`)
    return child
  }

  const stop = new AbortController()
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop.abort())
  const server = await serve(join(dir, "new"), port)
  console.warn(`server: PID ${process.pid}, port ${port}`)
  try {
    start(guard, "sentinel", {
      ...ownFolders(join(work, "sentinel-folders"), process.env),
      // The folder a launch without our variables uses: this copy holds its lock.
      LOADPATH_USER_DATA: testAppFolders(homedir())[0],
    })
    const env = ownFolders(join(work, "folders"), process.env)
    const old = start(installed, "old", env)
    console.warn(`old app: version ${String(versionOf(installed))}, to become ${String(wanted)}`)
    let replacedAt: number | null = null
    let updated: ChildProcess | null = null
    let relaunched = false
    while (!stop.signal.aborted) {
      const listing = execFileSync("ps", ["-axo", "pid=,args="], { encoding: "utf8" })
      for (const pid of strayCopies(listing, executable(installed), ours)) {
        process.kill(pid, "SIGKILL")
        relaunched = true
        console.warn(`killed PID ${pid}: Squirrel opened the new version`)
      }
      if (replacedAt === null && !isRunning(old) && versionOf(installed) === wanted) {
        replacedAt = Date.now()
        console.warn(`replaced: ${String(wanted)} is installed`)
      }
      if (
        updated === null &&
        replacedAt !== null &&
        (relaunched || Date.now() - replacedAt > RELAUNCH_MS)
      ) {
        execFileSync("codesign", ["--verify", "--deep", "--strict", installed])
        updated = start(installed, "updated", env)
        console.warn("updated: check its window, then stop this with Ctrl-C")
      }
      await sleep(WATCH_MS)
    }
  } finally {
    for (const child of children) if (isRunning(child)) child.kill("SIGTERM")
    for (let i = 0; i < 50 && children.some(isRunning); i++) await sleep(200)
    for (const child of children) if (isRunning(child)) child.kill("SIGKILL")
    server.closeAllConnections()
    server.close()
    const job = currentJob()
    if (job !== null) execFileSync("launchctl", ["remove", job])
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

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
