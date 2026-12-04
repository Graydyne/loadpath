import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "text",
    include: ["test/**/*.test.ts"],
  },
})
