import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "viewport",
    include: ["test/**/*.test.ts"],
  },
})
