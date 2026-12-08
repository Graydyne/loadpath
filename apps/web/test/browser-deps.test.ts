import { fileURLToPath } from "node:url"
import { tempDir } from "@loadpath/temp/testing"
import { createServer, type InlineConfig } from "vite"
import { expect, it } from "vitest"
import browserConfig from "../vitest.browser.config.ts"

const webDir = fileURLToPath(new URL("..", import.meta.url))

// The dependencies Vite's own scanner finds from the browser tests, the same crawl it runs at
// the start of a browser run. Vitest's own modules are Vitest's to optimise.
async function scannedDependencies(): Promise<string[]> {
  const config: InlineConfig = {
    configFile: false,
    root: webDir,
    resolve: browserConfig.resolve ?? {},
    cacheDir: tempDir(),
    logLevel: "silent",
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { entries: ["test/ui/**/*.test.tsx", "test/ui/setup.ts"], include: [] },
  }
  const server = await createServer(config)
  try {
    const optimizer = server.environments.client.depsOptimizer
    await optimizer?.scanProcessing
    const deps = Object.keys(optimizer?.metadata.discovered ?? {})
    return deps.filter((dep) => dep !== "vitest" && !dep.startsWith("vitest/")).toSorted()
  } finally {
    await server.close()
  }
}

// A dependency the browser tests import that is missing from optimizeDeps.include is found
// mid-run when the scanner misses it (a cold cache under load, a scan that fails after an
// install): Vite then re-optimises, answers the imports in flight with 504 and every test file
// loading at that moment fails with "Failed to fetch dynamically imported module".
it("optimises every dependency of the browser tests up front", async () => {
  const included = new Set(browserConfig.optimizeDeps?.include ?? [])
  const scanned = await scannedDependencies()
  // The scan itself ran: the chrome cannot render without React.
  expect(scanned).toContain("react")
  const missing = scanned.filter((dep) => !included.has(dep))
  expect(missing, "add these to optimizeDeps.include in vitest.browser.config.ts").toEqual([])
}, 60_000)
