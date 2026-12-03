// electron-builder afterPack hook: runs after the app folder is assembled and before signing.
// Fails the build when the tools for this platform and arch are missing or differ from their
// manifest, so an installer can never ship without its solver and mesher (extraResources
// silently copies nothing when packaging/build/<os>-<arch>/tools does not exist).
import { accessSync, constants, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { checkFiles } from "../src/manifest.ts"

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
    accessSync(join(tools, tool), process.platform === "win32" ? constants.F_OK : constants.X_OK)
  }
  console.warn(`after-pack: ${manifest.files.length} tool files verified for ${platform}`)
}
