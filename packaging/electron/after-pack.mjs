// electron-builder afterPack hook: runs after the app folder is assembled and before signing.
// Writes the `loadpath` command's launcher (src/cli-launcher.ts). Fails the build when the app is versioned 0.0.0, when it lacks a required resource
// (src/app-resources.ts: the web build, the tools, the notices, the samples), when a macOS app
// holds code for another arch (src/verify-arch.ts), when the tools for this platform and arch are
// missing or differ from their manifest, when their ccx is not the one packaging/src/solvers.ts
// ships on the platform (or is a PaStiX build while its licence is blocked), or when their
// licences or the licence folder are incomplete, so an installer can never ship without its
// solver and mesher or their licences (extraResources silently copies nothing when
// packaging/build/<os>-<arch>/tools does not exist).
import { accessSync, chmodSync, constants, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { missingResources } from "../src/app-resources.ts"
import { CLI_DIR, launcherFor } from "../src/cli-launcher.ts"
import {
  LICENSE_INDEX,
  SOURCE_OFFER,
  bundleText,
  licenseProblems,
  licenseTextProblems,
  noticeProblems,
} from "../src/licenses.ts"
import { checkFiles } from "../src/manifest.ts"
import { osFor } from "../src/os.ts"
import { dirReader, packageNoticeProblems } from "../src/package-notices.ts"
import { bundledSolvers, pastixBundleRefusal } from "../src/solvers.ts"
import { checkArches } from "../src/verify-arch.ts"

// electron-builder's Arch enum: 1 = x64, 3 = arm64.
const CONDA = {
  "darwin:3": "osx-arm64",
  "darwin:1": "osx-64",
  "linux:1": "linux-64",
  "win32:1": "win-64",
}

export default async function afterPack(context) {
  const key = `${context.electronPlatformName}:${context.arch}`
  const platform = CONDA[key]
  if (platform === undefined) throw new Error(`Loadpath ships no tools for ${key}.`)
  // Every run, kept result and report stamps this version (apps/server/src/version.ts).
  const version = context.packager.appInfo.version
  if (version === "0.0.0")
    throw new Error(`The app has version 0.0.0: set the release's in apps/desktop/package.json.`)
  const resources =
    context.electronPlatformName === "darwin"
      ? join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          "Contents",
          "Resources",
        )
      : join(context.appOutDir, "resources")
  const missing = missingResources(resources, platform)
  if (missing.length > 0) {
    throw new Error(
      `The packaged app at ${resources} is incomplete: ${missing.join("; ")}. bun run dist in apps/desktop makes all but the tools.`,
    )
  }
  // The `loadpath` command's launcher, written before signing so the signature seals it.
  const launcher = launcherFor(context.electronPlatformName, {
    productFilename: context.packager.appInfo.productFilename,
    executableName: context.packager.executableName ?? "",
  })
  writeFileSync(join(resources, CLI_DIR, launcher.name), launcher.text, { mode: launcher.mode })
  chmodSync(join(resources, CLI_DIR, launcher.name), launcher.mode)
  // esbuild bundles main and preload, so the app needs no node_modules. A runtime dependency
  // makes electron-builder copy workspace packages whole: @loadpath/packaging once dragged its
  // build/ folder (conda envs, other platforms' tools) into the installer.
  const deps = Object.keys(context.packager.info.metadata.dependencies ?? {})
  if (deps.length > 0) {
    throw new Error(
      `apps/desktop has runtime dependencies (${deps.join(", ")}); main is bundled, so make them devDependencies.`,
    )
  }
  // Every Mach-O in the app, Electron's and the tools', built for this arch alone: an Intel app
  // made on Apple silicon could carry arm64 code by mistake, and Rosetta would hide it.
  if (context.electronPlatformName === "darwin") {
    const app = join(resources, "..", "..")
    const { machO, problems } = checkArches(app, platform)
    if (problems.length > 0)
      throw new Error(
        `The ${platform} app holds code for another arch: ${problems.slice(0, 10).join("; ")}`,
      )
    console.warn(`after-pack: ${machO} Mach-O files, all ${platform}`)
  }
  const tools = join(resources, "tools")
  const manifest = JSON.parse(readFileSync(join(tools, "manifest.json"), "utf8"))
  if (manifest.platform !== platform) {
    throw new Error(`${tools} holds ${manifest.platform} tools, but this build is ${platform}.`)
  }
  const solvers = (manifest.linearSolvers ?? []).join(", ")
  const refusal = pastixBundleRefusal()
  if ((manifest.linearSolvers ?? []).includes("pastix") && refusal !== null)
    throw new Error(refusal)
  if (solvers !== bundledSolvers(platform).join(", ")) {
    throw new Error(
      `${tools} has a ccx with ${solvers || "no recorded solvers"}, but ${platform} ships ${bundledSolvers(platform).join(", ")} (packaging/src/solvers.ts).`,
    )
  }
  const problems = checkFiles(tools, manifest)
  if (problems.length > 0)
    throw new Error(`Bundled tools differ from their manifest: ${problems.slice(0, 10).join("; ")}`)
  for (const tool of [manifest.tools.ccx, manifest.tools.python, manifest.tools.gmsh]) {
    // The target's rule, not the build machine's: a Windows build made on a Mac has no exec bits.
    const target = osFor(context.electronPlatformName)
    accessSync(join(tools, tool), target.needsExecBit ? constants.X_OK : constants.F_OK)
  }
  // Licences: every tool file covered (the licence folder itself is a required resource).
  const index = JSON.parse(readFileSync(join(tools, LICENSE_INDEX), "utf8"))
  const unlicensed = licenseProblems(manifest, index)
  if (unlicensed.length > 0)
    throw new Error(`Bundled tools without licences: ${unlicensed.slice(0, 10).join("; ")}`)
  // ...and the texts are the copyleft licences they name, and the notices name every component.
  const notices = join(resources, "licenses")
  const wrong = [
    ...licenseTextProblems(index, bundleText(tools)),
    ...noticeProblems(
      index,
      readFileSync(join(notices, "THIRD-PARTY-LICENSES.txt"), "utf8"),
      readFileSync(join(notices, SOURCE_OFFER), "utf8"),
    ),
  ]
  if (wrong.length > 0)
    throw new Error(`The installer's licences are incomplete: ${wrong.slice(0, 10).join("; ")}`)
  // ...and the named ones every package must carry (CalculiX, Gmsh, OCCT, PaStiX, ...), with
  // Electron's and Chromium's notices; release.ts --verify checks each finished package again.
  const absent = packageNoticeProblems(platform, dirReader(resources))
  if (absent.length > 0)
    throw new Error(`The installer's licence files are incomplete: ${absent.join("; ")}`)
  console.warn(
    `after-pack: ${manifest.files.length} tool files and ${index.components.length} licences verified for ${platform}; linear solvers ${solvers}`,
  )
}
