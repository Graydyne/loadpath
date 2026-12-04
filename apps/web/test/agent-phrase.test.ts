import { describe, expect, it } from "vitest"
import { commandCatalog, type FaceId } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { agentPhrase } from "../src/lib/agent-phrase"
import { geometryNames, partPlaces } from "../src/lib/study-view"

// The agent cursor showed "support.add" under "Claude": a command id in human UI. Then it said
// "adding a fixture on faces.-Z" and "showing you hole1": geometry names, not words. Every
// command has a present-tense phrase, and the place is said in the session's words.

const maya = { kind: "human", name: "Maya" } as const
const demo = async () => {
  const c = new MockSessionClient({ agentLatencyMs: 0 })
  await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, maya)
  await c.execute({ cmd: "selection.name", name: "holes.mount", target: "hole1" }, maya)
  const reply = await c.snapshot()
  c.close()
  if (!reply.ok) throw new Error("no snapshot")
  return reply.snapshot
}
const f = (s: string) => s as FaceId
/** Geometry names, selectors, member syntax and face ids: none of them is words. */
const RAW = /\bfaces?\.|\bholes?\d|\bboss\d|\[\*?\d*\]|\bf\d+\b|^[<>|+-]/

describe("agent phrases", () => {
  it("cover every command in the catalog, in words", () => {
    for (const { name } of commandCatalog) {
      expect(agentPhrase(name, [], null), name).toMatch(/^[a-z][a-z ,'-]+$/)
    }
  })

  it("say the faces of every geometry name in the namer's words, for every command", async () => {
    const snap = await demo()
    const places = partPlaces(snap)
    const names = geometryNames(snap)
    expect(names.some((n) => n.name === "faces.-Z")).toBe(true)
    for (const { name } of commandCatalog)
      for (const n of names) expect(agentPhrase(name, n.faces, places), n.name).not.toMatch(RAW)
    const under = names.find((n) => n.name === "faces.-Z")?.faces ?? []
    expect(agentPhrase("support.add", under, places)).toMatch(/^adding a fixture on the /)
  })

  it("say a hole plainly", async () => {
    const snap = await demo()
    const hole = geometryNames(snap).find((n) => n.name === "hole1")?.faces ?? []
    expect(agentPhrase("view.focus", hole, partPlaces(snap))).toMatch(
      /^showing you the \w+ hole in the base$/,
    )
  })

  it("count the faces when there is no part to name them on", () => {
    expect(agentPhrase("geometry.query", [f("f1"), f("f3")], null)).toBe("looking at 2 faces")
    expect(agentPhrase("load.add", [f("f9")], null)).toBe("adding a load on a face")
    expect(agentPhrase("results.summary", [], null)).toBe("reading the results")
  })

  it("say where the session says the agent is pointing, in its words", () => {
    expect(agentPhrase("view.focus", [], null, "the weakest spot, the underside of the base")).toBe(
      "showing you the weakest spot, the underside of the base",
    )
  })
})

// Handles ("hole1") are for agents: MCP and CLI text add them (packages/text withHandles). The
// app says the namer's words alone, so nothing in it may add them.
describe("feature handles", () => {
  it("are never added to what the app shows", async () => {
    const { readdirSync, readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const src = join(import.meta.dirname, "..", "src")
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((file) =>
      /\.tsx?$/.test(file),
    )
    const adding = files.filter((file) =>
      /\b(withHandles|featureHandles)\b/.test(readFileSync(join(src, file), "utf8")),
    )
    expect(adding).toEqual([])
  })
})
