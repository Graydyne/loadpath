import { describe, expect, it } from "vitest"
import { formatNumber, materialLibrary, type Author, type CommandJson } from "@loadpath/contracts"
import { buildReport } from "@loadpath/report"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { reportInputOf } from "../src/lib/report-input"
import { verdictView } from "../src/lib/verdict"

/*
 * A result is judged against what it was solved with. After the material and the limit change,
 * the stale card and report still quote the old yield and limit, never the study's new ones.
 */

const you: Author = { kind: "human", name: "You" }

const exec = async (c: MockSessionClient, cmd: CommandJson) => {
  const r = await c.execute(cmd, you)
  expect(r.ok, JSON.stringify(r)).toBe(true)
}

const snapshotOf = async (c: MockSessionClient) => {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

const solved = async (c: MockSessionClient) => {
  const finished = new Promise<void>((resolve) => {
    const off = c.subscribe((e) => {
      if (e.type === "run.finished" || e.type === "run.failed") {
        off()
        resolve()
      }
    })
  })
  await exec(c, { cmd: "study.run" })
  await finished
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("a stale result", () => {
  it("quotes the yield and displacement limit it was solved with", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      {
        cmd: "support.add",
        kind: "fixed",
        target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
      },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "3 mm" },
    ] as const satisfies readonly CommandJson[])
      await exec(c, cmd)
    await solved(c)
    await exec(c, { cmd: "material.assign", material: "steel-a36" })
    await exec(c, { cmd: "study.set", maxDisplacement: "0.25 mm" })

    const snap = await snapshotOf(c)
    expect(snap.results?.stale).toBe(true)
    const results = snap.results
    if (!results) throw new Error("no results")
    const oldYield = `${formatNumber(materialLibrary["al-6061-t6"].yield ?? 0)} yield`
    const newYield = formatNumber(materialLibrary["steel-a36"].yield ?? 0)
    const card = verdictView(results.summary)
    expect(card.figures.join(" ")).toContain(oldYield)
    expect(`${card.facts.join(" ")} ${card.figures.join(" ")}`).not.toContain("0.25 mm")

    const input = reportInputOf(snap)
    if (input.summary === null) throw new Error("no summary")
    const report = text(buildReport({ ...input, summary: input.summary, images: {} }))
    expect(report).toContain(`of ${oldYield.replace(" yield", " MPa yield")}`)
    expect(report).toContain("of a 3 mm limit")
    expect(report).not.toContain(`${newYield} MPa yield`)
  })
})
