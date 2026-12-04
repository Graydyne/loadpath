// The layout check's pass/fail decision (scripts/layout-check/verdict.ts) on planted measurements,
// and the action list's own invariants. The browser run itself is `pnpm --filter @loadpath/web
// layout-check`, not part of `pnpm check`.
import { describe, expect, it } from "vitest"
import { ACTIONS } from "../scripts/layout-check/actions.ts"
import { describe as describeLocator, role, text, toWire } from "../scripts/layout-check/locator.ts"
import {
  type ActionResult,
  failureTable,
  judge,
  resultTable,
} from "../scripts/layout-check/verdict.ts"

const measured = (
  movePx: number,
  cls: number,
  extra: Partial<ActionResult> = {},
): ActionResult => ({
  action: "force: OK (setup complete)",
  cls,
  own: [{ control: 'button "Run study"', seen: true, movePx }],
  problems: [],
  ...extra,
})

describe("judge", () => {
  it("fails a 5 px move of the action's own control", () => {
    expect(judge(measured(5, 0))).toEqual([
      { action: "force: OK (setup complete)", kind: "moved", control: 'button "Run study"', px: 5 },
    ])
  })

  it("fails a CLS of 0.06", () => {
    expect(judge(measured(0, 0.06)).map((f) => f.kind)).toEqual(["cls"])
  })

  it("passes a 3 px move and a CLS of 0.04", () => {
    expect(judge(measured(3, 0.04))).toEqual([])
  })

  it("passes exactly at the limits (4 px, 0.05)", () => {
    expect(judge(measured(4, 0.05))).toEqual([])
  })

  it("fails a control that never appeared, instead of passing it silently", () => {
    const r = measured(0, 0, { own: [{ control: 'button "OK"', seen: false, movePx: 0 }] })
    expect(judge(r)).toEqual([{ action: r.action, kind: "missing", control: 'button "OK"' }])
  })

  it("fails a step that could not run, reported once rather than again per unseen control", () => {
    const r = measured(0, 0, {
      own: [{ control: 'button "OK"', seen: false, movePx: 0 }],
      problems: ['missing: button "OK"'],
    })
    expect(judge(r)).toEqual([{ action: r.action, kind: "step", detail: 'missing: button "OK"' }])
  })

  it("prints the failures as a table with the measured value and the limit", () => {
    const table = failureTable([...judge(measured(76, 0.06))])
    expect(table).toContain('button "Run study" moved')
    expect(table).toContain("76.0 px")
    expect(table).toContain("0.0600")
    expect(resultTable([measured(76, 0), measured(0, 0, { action: "palette open" })])).toMatch(
      /FAIL\s+force: OK[\s\S]*ok\s+palette open/,
    )
  })
})

describe("actions", () => {
  it("have unique names (they key the JSONL lines and screenshot files)", () => {
    const names = ACTIONS.map((a) => a.name)
    expect(new Set(names).size).toBe(names.length)
  })
})

describe("locators", () => {
  it("survive the trip to the page and read well in reports", () => {
    const loc = text(/^\d+%$/, role("status", undefined, role("navigation", "Commands")))
    expect(toWire(loc)).toEqual({
      text: { re: "^\\d+%$", flags: "" },
      within: { role: "status", within: { role: "navigation", name: { s: "Commands" } } },
    })
    expect(describeLocator(loc)).toBe('text /^\\d+%$/ in status in navigation "Commands"')
  })
})
