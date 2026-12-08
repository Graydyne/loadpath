import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Result } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { loadCases } from "../src/cases.ts"
import { type SuiteResult, type SupportedResult, runSuite } from "../src/suite.ts"

/*
 * A fast regression subset of the verification suite: three cases on their coarsest mesh, through
 * the full product path, with one tier 3 cross-check. The full suite runs with `bun run bench`.
 */

const SUBSET = ["axial-bar", "cantilever-end-load", "lame-cylinder"]

let result: SuiteResult

beforeAll(async () => {
  const cases = loadCases()
  if (Result.isFailure(cases)) throw new Error(cases.failure)
  result = await runSuite(
    cases.success.filter((c) => SUBSET.includes(c.id)),
    {
      mode: "quick",
      concurrency: 3,
      crossChecks: true,
      calculixTests: null,
      runsDir: mkdtempSync(join(tmpdir(), "loadpath-bench-test-")),
    },
  )
})

describe.each(SUBSET)("%s on a coarse mesh", (id) => {
  const outcome = (): SupportedResult => {
    const c = result.cases.find((x) => x.id === id)
    if (c?.status !== "supported") throw new Error(`${id} did not run`)
    return c
  }

  it("matches its reference solution within the PRD tolerances", () => {
    const c = outcome()
    expect(c.reasons).toEqual([])
    expect(c.pass).toBe(true)
  })

  it("passes the equilibrium check", () => {
    expect(outcome().runs.at(-1)?.equilibrium.status).toBe("pass")
  })
})

it("agrees with an independent CalculiX deck within 3 % (tier 3)", () => {
  const lame = result.cases.find((c) => c.id === "lame-cylinder")
  const cross = lame?.status === "supported" ? lame.crossCheck : null
  expect(cross?.failure).toBeNull()
  expect(cross?.quantities.length).toBeGreaterThan(0)
  expect(cross?.pass).toBe(true)
})
