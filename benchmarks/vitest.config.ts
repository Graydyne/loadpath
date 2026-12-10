import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "benchmarks",
    include: ["test/**/*.test.ts"],
    testTimeout: 900_000,
    hookTimeout: 300_000,
  },
})
