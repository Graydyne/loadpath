import { fileURLToPath } from "node:url"
import { build, type Rolldown } from "vite"
import { describe, expect, it } from "vitest"

/*
 * The web build runs the session core in the browser (the demo), so nothing Node-only may reach
 * it: no node: builtin (Vite would swap in an empty browser stub that fails at run time), no
 * Node platform layer, and none of the server's packages. The lint rule catches a direct import;
 * this catches one that arrives through a dependency.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url))

/** Module ids that must never be in the web bundle. */
const NODE_ONLY: readonly RegExp[] = [
  /^node:/,
  /__vite-browser-external/,
  /[\\/]@effect[\\/]platform-node/,
  /[\\/]apps[\\/]server[\\/]/,
  /[\\/]packages[\\/](tools|mesher-gmsh|solver-calculix)[\\/]/,
  /[\\/]packages[\\/]viewport[\\/]src[\\/]headless[\\/]/,
]

const bundledModules = async (): Promise<string[]> => {
  const result = await build({
    root: ROOT,
    configFile: `${ROOT}/vite.config.ts`,
    logLevel: "silent",
    build: { write: false },
  })
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[]
  return outputs.flatMap((o) =>
    o.output.flatMap((chunk) => (chunk.type === "chunk" ? chunk.moduleIds : [])),
  )
}

describe("the web bundle", () => {
  it("holds the session core and nothing Node-only", async () => {
    const modules = await bundledModules()
    expect(modules.some((id) => /[\\/]packages[\\/]session-core[\\/]src[\\/]/.test(id))).toBe(true)
    expect(modules.filter((id) => NODE_ONLY.some((pattern) => pattern.test(id)))).toEqual([])
  }, 120_000)
})
