import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "study",
    include: ["test/**/*.test.ts"],
  },
})
