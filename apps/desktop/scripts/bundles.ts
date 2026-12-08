import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { CLI_DIR, CLI_SCRIPT } from "@loadpath/packaging/cli-launcher"
import type { BuildOptions } from "esbuild"

/*
 * The desktop app's bundles, main (ESM), preload (CJS: sandboxed preloads cannot load ESM) and the
 * `loadpath` command it ships (ESM), as esbuild options. build.ts writes them into out/; bundled-modules.ts lists what they take in,
 * for the licence notices. One definition, so the notices see exactly what ships.
 */

export const DESKTOP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const out = join(DESKTOP_ROOT, "out")

const common: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node24",
  external: ["electron"],
  sourcemap: true,
  logLevel: "warning",
}

/** CommonJS dependencies call require(); an ESM bundle gives them one. */
const ESM_REQUIRE = {
  js: 'import { createRequire as __loadpathCreateRequire } from "node:module"; const require = __loadpathCreateRequire(import.meta.url);',
}

/** The `loadpath` command the app ships in Resources/cli, run by the app's own runtime as Node. */
export const CLI_BUNDLE: BuildOptions = {
  ...common,
  entryPoints: [join(DESKTOP_ROOT, "..", "cli", "src", "app-main.ts")],
  outfile: join(out, CLI_DIR, CLI_SCRIPT),
  format: "esm",
  // Shipped outside the asar as a plain resource: no source map beside it.
  sourcemap: false,
  banner: ESM_REQUIRE,
  // playwright-core is neither bundled nor shipped, so the app's CLI prints no PDF: the printer
  // loads it as an optional module (server/optional-module.ts) and the export says it is missing.
  external: ["bufferutil", "utf-8-validate", "playwright-core"],
}

export const BUNDLES: readonly BuildOptions[] = [
  {
    ...common,
    entryPoints: [join(DESKTOP_ROOT, "src", "main.ts")],
    outfile: join(out, "main", "main.js"),
    format: "esm",
    banner: ESM_REQUIRE,
    // Optional native speedups of ws; it falls back to JS when they are missing. playwright-core
    // prints PDFs for `loadpath serve` only: the app prints with Electron and never loads it.
    external: ["electron", "bufferutil", "utf-8-validate", "playwright-core"],
  },
  {
    ...common,
    entryPoints: [join(DESKTOP_ROOT, "src", "preload.ts")],
    outfile: join(out, "preload", "preload.cjs"),
    format: "cjs",
  },
  CLI_BUNDLE,
]
