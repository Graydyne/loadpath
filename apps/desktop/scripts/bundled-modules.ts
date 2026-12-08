import { resolve } from "node:path"
import { build } from "esbuild"
import { BUNDLES, DESKTOP_ROOT } from "./bundles.ts"

/*
 * Every source file main and preload bundle, as a JSON array of absolute paths on stdout: the
 * desktop app's half of the licence notices' input (packaging/src/bundle-inputs.ts). It runs the
 * real bundles (bundles.ts) and writes nothing.
 */

const results = await Promise.all(
  BUNDLES.map((options) =>
    build({ ...options, write: false, metafile: true, absWorkingDir: DESKTOP_ROOT }),
  ),
)
const files = new Set<string>()
for (const { metafile } of results)
  for (const input of Object.keys(metafile.inputs))
    // Inputs are paths relative to absWorkingDir; a namespaced one ("<define:...>") is not a file.
    if (!/^[a-z-]+:/.test(input)) files.add(resolve(DESKTOP_ROOT, input))
process.stdout.write(`${JSON.stringify([...files].toSorted())}\n`)
