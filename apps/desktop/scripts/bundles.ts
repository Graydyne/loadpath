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

export const BUNDLES: readonly BuildOptions[] = [
  {
    ...common,
    entryPoints: [join(DESKTOP_ROOT, "src", "main.ts")],
    outfile: join(out, "main", "main.js"),
    format: "esm",
    // ws and other CommonJS dependencies call require(); give the ESM bundle one.
    banner: {
      js: 'import { createRequire as __loadpathCreateRequire } from "node:module"; const require = __loadpathCreateRequire(import.meta.url);',
    },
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
  // The `loadpath` command the app ships in Resources/cli, run by the app's own runtime as Node.
  {
    ...common,
    entryPoints: [join(DESKTOP_ROOT, "..", "cli", "src", "app-main.ts")],
    outfile: join(out, CLI_DIR, CLI_SCRIPT),
    format: "esm",
    // Shipped outside the asar as a plain resource: no source map beside it.
    sourcemap: false,
    banner: {
      js: 'import { createRequire as __loadpathCreateRequire } from "node:module"; const require = __loadpathCreateRequire(import.meta.url);',
    },
    // No browser ships with the app's CLI: its PDF export needs an installed Chrome (server/pdf.ts),
    // and playwright-core is not bundled, so that export says it is missing.
    external: ["bufferutil", "utf-8-validate", "playwright-core"],
  },
]
