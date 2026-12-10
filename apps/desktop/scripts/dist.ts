import { execFileSync, spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { debScripts } from "@loadpath/packaging/deb-scripts"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  builderAppDir,
  builderArgs,
  builderTarget,
  hostPlatform,
  installerTarget,
  isMac,
} from "@loadpath/packaging/platform"
import {
  builderEnv,
  builderSigningArgs,
  chooseSigning,
  notarytoolSubmitArgs,
  redact,
} from "@loadpath/packaging/signing"
import { builderFeedArgs, builderPassThrough, chooseFeed } from "@loadpath/packaging/update-feed"
import { MAC_FEED, collectMacFeed } from "@loadpath/packaging/merge-update-yml"
import { createInterface } from "node:readline"
import { Schema } from "effect"

/*
 * bun run dist [--x64|--arm64|--platform=<p>] [-- electron-builder flags]: this machine's
 * installer (on a Mac, the arch the flag names; on Linux x64, --platform=win-64 makes the Windows
 * one with Wine), built from scratch, unsigned.
 * bun run dist:release: the same, signed with the named Developer ID (packaging/MACOS.md) and, when
 * an App Store Connect API key is named too, notarised (the app by electron-builder, then the DMG
 * here, both stapled), with the update feed (packaging/src/update-feed.ts): GitHub releases of Graydyne/loadpath, or with
 * --update-server=http://127.0.0.1:<port>/ a local test server. Nothing is ever published.
 *
 * electron-builder never searches the keychain (src/signing.ts): an unsigned build prompts for
 * nothing, and a signed one is signed on purpose.
 *
 * The tools bundle takes minutes to stage and verify, so it stays its own step (node
 * packaging/src/build.ts); this checks it is there before anything else runs. Then it builds
 * the web app, main and preload, writes the notices, and packages this platform and arch only.
 * The afterPack hook (packaging/electron/after-pack.mjs) checks the result.
 */

/** What notarytool submit --output-format json prints. */
const NotaryReply = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
})

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const repo = join(root, "..", "..")

const release = process.argv.includes("--release")
const host = hostPlatform()
if (host === null)
  throw new Error("Loadpath builds installers on macOS, Linux x64 and Windows x64.")
const { platform, rest: passThrough } = installerTarget(
  host,
  builderPassThrough(process.argv.slice(2)),
)
/** Where electron-builder writes: dist/, unless the flags say otherwise (a test's own folder). */
const output =
  passThrough
    .find((a) => a.startsWith("-c.directories.output="))
    ?.slice("-c.directories.output=".length) ?? join(root, "dist")

const manifest = join(repo, "packaging", "build", builderTarget(platform), "tools", "manifest.json")
if (!existsSync(manifest)) {
  throw new Error(
    `No ${platform} tools are staged (${manifest} is missing): run node packaging/src/build.ts --platform ${platform} first.`,
  )
}
const staged: unknown = JSON.parse(readFileSync(manifest, "utf8")).platform
if (staged !== platform)
  throw new Error(`${manifest} holds ${String(staged)} tools, but this build is ${platform}.`)

if (release && platform !== "osx-arm64" && platform !== "osx-64")
  throw new Error("bun run dist:release signs macOS builds only.")
// Before anything builds: a release without a usable identity stops here.
const signing = chooseSigning(release, process.env)
const feed = chooseFeed(signing, process.argv.slice(2))

const run = (command: string, args: readonly string[], cwd = repo) =>
  execFileSync(command, args, { cwd, stdio: "inherit" })

run("bun", ["run", "build"], join(repo, "apps", "web"))
run("node", [join(root, "scripts", "build.ts")])
run("node", [join(repo, "packaging", "src", "notices.ts"), "--platform", platform])

/**
 * electron-builder, with the signing choice's environment and the identity kept out of the log.
 * Started through Bun so it sees Bun as the package manager (npm_config_user_agent): run as a
 * plain node script it would guess npm.
 */
const builder = (args: readonly string[]) =>
  new Promise<void>((done, fail) => {
    const child = spawn("bun", ["x", "electron-builder", ...args], {
      cwd: root,
      env: builderEnv(process.env, signing),
      stdio: ["ignore", "pipe", "pipe"],
    })
    for (const [from, to] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ] as const)
      createInterface({ input: from }).on("line", (l) => to.write(`${redact(l, signing)}\n`))
    child.on("error", fail)
    child.on("close", (code) =>
      code === 0 ? done() : fail(new Error(`electron-builder exited with ${String(code)}`)),
    )
  })

/** A check whose output names the identity: run it, print what it says with that taken out. */
const check = (command: string, args: readonly string[]) => {
  const result = spawnSync(command, args, { encoding: "utf8" })
  for (const l of `${result.stdout}${result.stderr}`.split("\n").filter((x) => x !== ""))
    process.stdout.write(`${redact(l, signing)}\n`)
  if (result.status !== 0)
    throw new Error(`${command} ${args[0] ?? ""} failed (exit ${String(result.status)}).`)
}

/**
 * The .deb's maintainer scripts: the electron-builder's own, from the copy this build runs, with
 * the `loadpath` command's link added (packaging/src/deb-scripts.ts).
 */
const debScriptArgs = (): readonly string[] => {
  const builderLib = createRequire(
    createRequire(join(root, "package.json")).resolve("electron-builder/package.json"),
  ).resolve("app-builder-lib/package.json")
  const templates = join(dirname(builderLib), "templates", "linux")
  const scripts = debScripts({
    afterInstall: readFileSync(join(templates, "after-install.tpl"), "utf8"),
    afterRemove: readFileSync(join(templates, "after-remove.tpl"), "utf8"),
  })
  const dir = join(root, "out", "deb")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "after-install.sh"), scripts.afterInstall)
  writeFileSync(join(dir, "after-remove.sh"), scripts.afterRemove)
  return [
    `-c.deb.afterInstall=${join(dir, "after-install.sh")}`,
    `-c.deb.afterRemove=${join(dir, "after-remove.sh")}`,
  ]
}

const started = Date.now()
await builder([
  ...builderArgs(platform),
  ...builderSigningArgs(signing),
  ...builderFeedArgs(feed),
  ...(platform === "linux-64" ? debScriptArgs() : []),
  ...passThrough,
])

// Each arch's build writes latest-mac.yml for itself: keep it per arch, and merge both arches'
// feeds when they share this folder (packaging/src/merge-update-yml.ts).
const feedFile = join(output, MAC_FEED)
if (isMac(platform) && existsSync(feedFile) && statSync(feedFile).mtimeMs >= started)
  process.stdout.write(`${collectMacFeed(output, platform)}\n`)

if (signing.kind === "developer-id") {
  // Loadpath.app, or the test build's own product name (a test keeps its app apart).
  const folder = join(output, builderAppDir(platform))
  const bundle = readdirSync(folder).find((name) => name.endsWith(".app"))
  if (bundle === undefined) throw new Error(`No app was built in ${folder}.`)
  const app = join(folder, bundle)
  run("codesign", ["--verify", "--deep", "--strict", app])
  run("node", [join(repo, "packaging", "src", "signatures.ts"), app])

  // electron-builder notarised and stapled the app; the DMG around it needs its own ticket.
  const dmgs = readdirSync(output)
    .filter((name) => name.endsWith(".dmg"))
    .map((name) => join(output, name))
    .filter((path) => statSync(path).mtimeMs >= started)
  for (const dmg of dmgs) {
    const submit = notarytoolSubmitArgs(dmg, signing)
    if (submit === null) break
    process.stdout.write(`Notarising ${dmg} (this waits for Apple, often a few minutes)\n`)
    const result = spawnSync("xcrun", submit, { encoding: "utf8" })
    const reply = Schema.decodeUnknownSync(NotaryReply)(JSON.parse(result.stdout || "{}"))
    if (reply.status !== "Accepted")
      throw new Error(
        `Apple did not accept ${dmg}: ${reply.status ?? redact(result.stderr, signing)}. Read why with xcrun notarytool log ${reply.id ?? "<submission id>"} and the same key.`,
      )
    check("xcrun", ["stapler", "staple", dmg])
    check("xcrun", ["stapler", "validate", dmg])
    check("spctl", ["-a", "-vv", "-t", "install", dmg])
  }
  if (signing.notarize !== null) {
    check("xcrun", ["stapler", "validate", app])
    check("spctl", ["-a", "-vv", app])
  }
}
