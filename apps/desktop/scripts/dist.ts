import { execFileSync, spawn } from "node:child_process"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { currentOsName } from "@loadpath/packaging/os"
import { builderArgs, builderTarget, hostPlatform } from "@loadpath/packaging/platform"
import { builderEnv, builderSigningArgs, chooseSigning, redact } from "@loadpath/packaging/signing"
import { builderFeedArgs, builderPassThrough, chooseFeed } from "@loadpath/packaging/update-feed"
import { createInterface } from "node:readline"

/*
 * pnpm dist [-- electron-builder flags]: this machine's installer, built from scratch, unsigned.
 * pnpm dist:release: the same, signed with the named Developer ID (packaging/MACOS.md), with the
 * update feed (packaging/src/update-feed.ts): GitHub releases of Graydyne/loadpath, or with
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

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const repo = join(root, "..", "..")

const release = process.argv.includes("--release")
const passThrough = builderPassThrough(process.argv.slice(2))
/** Where electron-builder writes: dist/, unless the flags say otherwise (a test's own folder). */
const output =
  passThrough
    .find((a) => a.startsWith("-c.directories.output="))
    ?.slice("-c.directories.output=".length) ?? join(root, "dist")

const platform = hostPlatform()
if (platform === null)
  throw new Error("Loadpath builds installers on macOS, Linux x64 and Windows x64.")

const manifest = join(repo, "packaging", "build", builderTarget(platform), "tools", "manifest.json")
if (!existsSync(manifest)) {
  throw new Error(
    `No ${platform} tools are staged (${manifest} is missing): run node packaging/src/build.ts first.`,
  )
}
const staged: unknown = JSON.parse(readFileSync(manifest, "utf8")).platform
if (staged !== platform)
  throw new Error(`${manifest} holds ${String(staged)} tools, but this machine builds ${platform}.`)

if (release && platform !== "osx-arm64" && platform !== "osx-64")
  throw new Error("pnpm dist:release signs macOS builds only.")
// Before anything builds: a release without a usable identity stops here.
const signing = chooseSigning(release, process.env)
const feed = chooseFeed(signing, process.argv.slice(2))

// pnpm is pnpm.cmd on Windows, which only a shell runs.
const shell = currentOsName() === "win32"
const run = (command: string, args: readonly string[], cwd = repo) =>
  execFileSync(command, args, { cwd, stdio: "inherit", shell })

run("pnpm", ["--filter", "@loadpath/web", "build"])
run("node", [join(root, "scripts", "build.ts")])
run("node", [join(repo, "packaging", "src", "notices.ts"), "--platform", platform])

/** electron-builder, with the signing choice's environment and the identity kept out of the log. */
const builder = (args: readonly string[]) =>
  new Promise<void>((done, fail) => {
    const child = spawn("pnpm", ["exec", "electron-builder", ...args], {
      cwd: root,
      env: builderEnv(process.env, signing),
      stdio: ["ignore", "pipe", "pipe"],
      shell,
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

await builder([
  ...builderArgs(platform),
  ...builderSigningArgs(signing),
  ...builderFeedArgs(feed),
  ...passThrough,
])

if (signing.kind === "developer-id") {
  // Loadpath.app, or the test build's own product name (a test keeps its app apart).
  const folder = join(output, builderTarget(platform))
  const bundle = readdirSync(folder).find((name) => name.endsWith(".app"))
  if (bundle === undefined) throw new Error(`No app was built in ${folder}.`)
  const app = join(folder, bundle)
  run("codesign", ["--verify", "--deep", "--strict", app])
  run("node", [join(repo, "packaging", "src", "signatures.ts"), app])
}
