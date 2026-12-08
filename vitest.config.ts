import { defineConfig } from "vitest/config"
import { isolateUserFolders } from "./test/isolate-user-folders.ts"
import { CORES_PER_WORKER } from "./test-workers.ts"

// Workers inherit this process's environment; a value already set (a CI runner's) wins.
process.env.LOADPATH_SOLVER_CORES ??= String(CORES_PER_WORKER)
// Tests never touch the real ~/.loadpath or the desktop app's folder; the global setup checks.
isolateUserFolders(process.env)

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    projects: [
      // Repo-wide rules (test/*.test.ts), such as the clean-room scan.
      { test: { name: "root", include: ["test/**/*.test.ts"] } },
      "packages/*",
      "apps/server",
      "apps/cli",
      "apps/web",
      // The chrome's interaction tests, in headless Chrome (apps/web/test/ui).
      "apps/web/vitest.browser.config.ts",
      "apps/desktop",
      "benchmarks",
      "evals",
      "packaging",
    ],
  },
})
