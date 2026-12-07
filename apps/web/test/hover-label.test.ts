import { describe, expect, it } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { hoverWords } from "../src/components/viewport/HoverLabel"

// Hovering a face said "face.-Y Plane · f2": a geometry name, its kind and a face id. The label
// says the namer's words for the face, and nothing else.

/** Geometry names, selectors, member syntax and face ids (as in agent-phrase.test.ts). */
const RAW = /\bfaces?\.|\bholes?\d|\bboss\d|\[\*?\d*\]|\bf\d+\b|^[<>|+-]/

const bracket = async () => {
  const c = new MockSessionClient({ agentLatencyMs: 0 })
  await c.execute(
    { cmd: "geometry.import", path: "l-bracket.step" },
    { kind: "human", name: "Maya" },
  )
  const reply = await c.snapshot()
  c.close()
  if (!reply.ok) throw new Error("no snapshot")
  return reply.snapshot
}

describe("the hover label", () => {
  it("names every face of the bracket in words, never by id, selector or handle", async () => {
    const snap = await bracket()
    const g = snap.geometry
    if (g?.status !== "loaded") throw new Error("no geometry")
    expect(g.faces.length).toBeGreaterThan(5)
    for (const f of g.faces) {
      const words = hoverWords(f.id, snap)
      expect(words, f.id).not.toBeNull()
      expect(words, f.id).not.toMatch(RAW)
      expect(words, f.id).not.toContain(f.id)
    }
  })

  it("is fed by the namer alone: viewport components never read geometry names", async () => {
    const { readdirSync, readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const dir = join(import.meta.dirname, "..", "src", "components", "viewport")
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) =>
      /\.tsx?$/.test(f),
    )
    const reading = files.filter((f) =>
      /\bgeometryNames\b/.test(readFileSync(join(dir, f), "utf8")),
    )
    expect(reading).toEqual([])
  })
})
