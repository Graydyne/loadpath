import { cp, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { type BuildOptions, build } from "esbuild"

/*
 * Bundle main (ESM) and preload (CJS: sandboxed preloads cannot load ESM) into out/. The web app
 * is built separately by apps/web and loaded from its dist/ (prod) or the Vite dev server (dev).
 *
 * @loadpath/mesher-gmsh finds its Python helpers at `<dir of this module>/../python`; bundled into
 * out/main/main.js that is out/python, so copy them there.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const out = join(root, "out")
const mesher = join(root, "..", "..", "packages", "mesher-gmsh")

await rm(out, { recursive: true, force: true })

const common: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node24",
  external: ["electron"],
  sourcemap: true,
  logLevel: "warning",
}

await Promise.all([
  build({
    ...common,
    entryPoints: [join(root, "src", "main.ts")],
    outfile: join(out, "main", "main.js"),
    format: "esm",
    // ws and other CommonJS dependencies call require(); give the ESM bundle one.
    banner: {
      js: 'import { createRequire as __loadpathCreateRequire } from "node:module"; const require = __loadpathCreateRequire(import.meta.url);',
    },
    // Optional native speedups of ws; it falls back to JS when they are missing. playwright-core
    // prints PDFs for `loadpath serve` only: the app prints with Electron and never loads it.
    external: ["electron", "bufferutil", "utf-8-validate", "playwright-core"],
  }),
  build({
    ...common,
    entryPoints: [join(root, "src", "preload.ts")],
    outfile: join(out, "preload", "preload.cjs"),
    format: "cjs",
  }),
  cp(join(mesher, "python"), join(out, "python"), {
    recursive: true,
    filter: (src) => !src.includes("__pycache__"),
  }),
])
