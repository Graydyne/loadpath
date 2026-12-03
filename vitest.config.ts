import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      // Repo-wide rules (test/*.test.ts), such as the clean-room scan.
      { test: { name: "root", include: ["test/**/*.test.ts"] } },
      "packages/*",
      "apps/server",
      "apps/cli",
      "apps/web",
      "apps/desktop",
      "benchmarks",
      "evals",
      "packaging",
    ],
  },
})
