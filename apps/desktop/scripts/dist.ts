import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { currentOsName } from "@loadpath/packaging/os"
import { builderArgs, builderTarget, hostPlatform } from "@loadpath/packaging/platform"

/*
 * pnpm dist [-- electron-builder flags]: this machine's installer, built from scratch.
 *
 * The tools bundle takes minutes to stage and verify, so it stays its own step (node
 * packaging/src/build.ts); this checks it is there before anything else runs. Then it builds
 * the web app, main and preload, writes the notices, and packages this platform and arch only.
 * The afterPack hook (packaging/electron/after-pack.mjs) checks the result.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const repo = join(root, "..", "..")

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

// pnpm is pnpm.cmd on Windows, which only a shell runs.
const shell = currentOsName() === "win32"
const run = (command: string, args: readonly string[], cwd = repo) =>
  execFileSync(command, args, { cwd, stdio: "inherit", shell })

run("pnpm", ["--filter", "@loadpath/web", "build"])
run("node", [join(root, "scripts", "build.ts")])
run("node", [join(repo, "packaging", "src", "notices.ts"), "--platform", platform])
run("pnpm", ["exec", "electron-builder", ...builderArgs(platform), ...process.argv.slice(2)], root)
