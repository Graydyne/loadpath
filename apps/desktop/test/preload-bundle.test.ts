import { join } from "node:path"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"

// The sandboxed preload parses on every window load and only forwards IPC; decoding lives in main
// and in the web bridge. Bundle it as scripts/build.ts does and keep effect out of it.
describe("preload bundle", () => {
  it("imports no effect module and stays under 20 KB", async () => {
    const result = await build({
      entryPoints: [join(import.meta.dirname, "..", "src", "preload.ts")],
      bundle: true,
      platform: "node",
      target: "node24",
      format: "cjs",
      external: ["electron"],
      write: false,
      metafile: true,
      logLevel: "silent",
    })
    const inputs = Object.keys(result.metafile.inputs)
    expect(inputs.filter((path) => /(^|\/)node_modules\/.*effect/.test(path))).toEqual([])
    const bytes = result.outputFiles.reduce((sum, file) => sum + file.contents.byteLength, 0)
    expect(bytes).toBeLessThan(20_000)
  })
})
