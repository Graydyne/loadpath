import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "packaging",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
})
