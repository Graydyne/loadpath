import { cp, rm } from "node:fs/promises"
import { join } from "node:path"
import { CLI_DIR, CLI_SKILL } from "@loadpath/packaging/cli-launcher"
import { build } from "esbuild"
import { BUNDLES, DESKTOP_ROOT } from "./bundles.ts"

/*
 * Bundle main, preload and the `loadpath` command into out/ (bundles.ts). The web app is built
 * separately by apps/web and loaded from its dist/ (prod) or the Vite dev server (dev).
 *
 * @loadpath/mesher-gmsh finds its Python helpers at `<dir of this module>/../python`; bundled into
 * out/main/main.js that is out/python, so copy them there. @loadpath/mcp reads its playbook at
 * `<dir of this module>/../skill`, so the command's bundle gets it beside it (out/cli/skill).
 */

const out = join(DESKTOP_ROOT, "out")
const packages = join(DESKTOP_ROOT, "..", "..", "packages")

await rm(out, { recursive: true, force: true })

await Promise.all([
  ...BUNDLES.map((options) => build(options)),
  cp(join(packages, "mesher-gmsh", "python"), join(out, "python"), {
    recursive: true,
    filter: (src) => !src.includes("__pycache__"),
  }),
  cp(join(packages, "mcp", "src", "skill", "loadpath-fea.md"), join(out, CLI_DIR, CLI_SKILL)),
])
