import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "temp",
    include: ["test/**/*.test.ts"],
  },
})
