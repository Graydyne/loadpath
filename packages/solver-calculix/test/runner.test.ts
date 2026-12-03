import { describe, expect, it } from "vitest"
import { solveDeck } from "../src/index.ts"
import { failureOf, workDir } from "./fixtures.ts"

describe("solveDeck", () => {
  it("turns a CalculiX input error into SolverFailed with the log", async () => {
    const error = await failureOf(
      solveDeck({
        deck: "*NODE\n1, 0, 0, 0\n*ELEMENT, TYPE=C3D10\n1, 1, 2\n*STEP\n*STATIC\n*END STEP\n",
        workDir: workDir(),
        nodeCount: 1,
        elementCount: 1,
      }),
    )
    expect(error.code).toBe("SolverFailed")
    expect(error.message).toContain("*ERROR")
    expect(error.details).toBeDefined()
  })
})
