// electron-builder afterPack hook: runs after the app folder is assembled and before signing.
// Fails the build when the tools for this platform and arch are missing or differ from their
// manifest, or when their licences or the licence folder are incomplete, so an installer can
// never ship without its solver and mesher or their licences (extraResources silently copies
// nothing when packaging/build/<os>-<arch>/tools does not exist).
import { accessSync, constants, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { LICENSE_INDEX, licenseProblems } from "../src/licenses.ts"
import { checkFiles } from "../src/manifest.ts"
import { osFor } from "../src/os.ts"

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
  const resources =
    context.electronPlatformName === "darwin"
      ? join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          "Contents",
          "Resources",
        )
      : join(context.appOutDir, "resources")
  // esbuild bundles main and preload, so the app needs no node_modules. A runtime dependency
  // makes electron-builder copy workspace packages whole: @loadpath/packaging once dragged its
  // build/ folder (conda envs, other platforms' tools) into the installer.
  const deps = Object.keys(context.packager.info.metadata.dependencies ?? {})
  if (deps.length > 0) {
    throw new Error(
      `apps/desktop has runtime dependencies (${deps.join(", ")}); main is bundled, so make them devDependencies.`,
    )
  }
  const tools = join(resources, "tools")
  const manifestPath = join(tools, "manifest.json")
  if (!existsSync(manifestPath)) {
    throw new Error(
      `${tools} has no manifest.json: run node packaging/src/build.ts on ${platform} first.`,
    )
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  if (manifest.platform !== platform) {
    throw new Error(`${tools} holds ${manifest.platform} tools, but this build is ${platform}.`)
  }
  const problems = checkFiles(tools, manifest)
  if (problems.length > 0)
    throw new Error(`Bundled tools differ from their manifest: ${problems.slice(0, 10).join("; ")}`)
  for (const tool of [manifest.tools.ccx, manifest.tools.python, manifest.tools.gmsh]) {
    // The target's rule, not the build machine's: a Windows build made on a Mac has no exec bits.
    const target = osFor(context.electronPlatformName)
    accessSync(join(tools, tool), target.needsExecBit ? constants.X_OK : constants.F_OK)
  }
  // Licences: every tool file covered, and the app's licence folder from notices.ts present.
  const index = JSON.parse(readFileSync(join(tools, LICENSE_INDEX), "utf8"))
  const unlicensed = licenseProblems(manifest, index)
  if (unlicensed.length > 0)
    throw new Error(`Bundled tools without licences: ${unlicensed.slice(0, 10).join("; ")}`)
  for (const file of ["THIRD-PARTY-LICENSES.txt", "SOURCE-OFFER.txt", "NOTICE"]) {
    if (!existsSync(join(resources, "licenses", file))) {
      throw new Error(
        `${join(resources, "licenses", file)} is missing: run node packaging/src/notices.ts --platform ${platform} first.`,
      )
    }
  }
  console.warn(
    `after-pack: ${manifest.files.length} tool files and ${index.components.length} licences verified for ${platform}`,
  )
}
