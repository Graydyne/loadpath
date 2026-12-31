import type { StaticSummary } from "@loadpath/contracts"
import { UNTRUSTED_HEADLINE, concluded } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import { summary as fixture } from "../../contracts/test/summary-fixture"
import { applyAll, bracketStudy } from "../../study/test/helpers"
import { rowFrom } from "../src/sweep-scale.ts"

/* A row scaled from a solved run is judged by that run's checks as well as by its own numbers. */

const base = applyAll(bracketStudy(), [{ cmd: "study.set", targetSafetyFactor: 1.1 }])
const at = (value: string) =>
  applyAll(base, [{ cmd: "item.update", id: "load-1", patch: { value } }])

const solved = (status: "warn" | "fail"): StaticSummary => {
  const { verdict, quality } = concluded(
    {
      ...fixture.verdict,
      outcome: "holds",
      pass: true,
      missed: [],
      motion: { kind: "small", share: 0.001 },
    },
    [{ id: "convergence", status, message: "It went from 3.63 to 3.17." }],
  )
  return { ...fixture, verdict, quality }
}

const half = (summary: StaticSummary) =>
  rowFrom("250 N", at("250 N"), { value: "500 N", study: at("500 N"), summary })

describe("a sweep row scaled from a solved run", () => {
  it("passes nothing when that run failed a quality check", () => {
    expect(half(solved("fail"))).toMatchObject({
      headline: UNTRUSTED_HEADLINE,
      metrics: { pass: null, unreliable: "It went from 3.63 to 3.17." },
    })
  })

  it("is judged by its own numbers when that run only warned", () => {
    expect(half(solved("warn"))).toMatchObject({ metrics: { pass: true, unreliable: null } })
  })
})
