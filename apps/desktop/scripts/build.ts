import { cp, rm } from "node:fs/promises"
import { join } from "node:path"
import { build } from "esbuild"
import { BUNDLES, DESKTOP_ROOT } from "./bundles.ts"

/*
 * Bundle main and preload into out/ (bundles.ts). The web app is built separately by apps/web and
 * loaded from its dist/ (prod) or the Vite dev server (dev).
 *
 * @loadpath/mesher-gmsh finds its Python helpers at `<dir of this module>/../python`; bundled into
 * out/main/main.js that is out/python, so copy them there.
 */

const out = join(DESKTOP_ROOT, "out")
const mesher = join(DESKTOP_ROOT, "..", "..", "packages", "mesher-gmsh")

await rm(out, { recursive: true, force: true })

await Promise.all([
  ...BUNDLES.map((options) => build(options)),
  cp(join(mesher, "python"), join(out, "python"), {
    recursive: true,
    filter: (src) => !src.includes("__pycache__"),
  }),
])
