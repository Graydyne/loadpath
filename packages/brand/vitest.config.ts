import { defineProject } from "vitest/config"

export default defineProject({
  test: {
    name: "brand",
    include: ["test/**/*.test.ts"],
  },
})
