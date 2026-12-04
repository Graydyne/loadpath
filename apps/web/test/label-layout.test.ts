import { describe, expect, it } from "vitest"
import { labelRect, placeLabels } from "../src/lib/label-layout"

// The Max sat under "Singular 2" when the two spots were close on screen.
const view = { width: 800, height: 600 }
const label = (x: number, y: number) => ({ x, y, w: 120, h: 24, visible: true })

describe("placeLabels", () => {
  it("puts a lone label up and to the right", () => {
    expect(placeLabels([label(400, 300)], view)).toEqual([{ x: "e", y: "n" }])
  })

  it("moves a later label off an earlier one, so no two labels overlap", () => {
    const labels = [label(400, 300), label(410, 305)]
    const sides = placeLabels(labels, view)
    expect(sides[1]).not.toEqual(sides[0])
    const [a, b] = labels.map((l, i) => labelRect(l, sides[i] ?? { x: "e", y: "n" }))
    expect(a && b && (a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t)).toBe(true)
  })

  it("keeps a label inside the viewport near its right edge", () => {
    expect(placeLabels([label(780, 300)], view)).toEqual([{ x: "w", y: "n" }])
  })

  // Audit #10: the agent cursor's "adding a fixture on holes.mount" landed on the Max callout.
  it("keeps labels off boxes already on screen, such as the agent's label", () => {
    const agent = { l: 400, t: 230, r: 640, b: 290 }
    const [side] = placeLabels([label(400, 300)], view, [agent])
    const r = labelRect(label(400, 300), side ?? { x: "e", y: "n" })
    expect(r.r <= agent.l || agent.r <= r.l || r.b <= agent.t || agent.b <= r.t).toBe(true)
  })
})

// Dry run 4: the agent's words, pointing at the spot a callout marks, sat over that callout. The
// agent's words are laid out by the same rule: no label covers another, or another's dot.
const dotOf = (l: { x: number; y: number }) => ({
  l: l.x - 6,
  t: l.y - 6,
  r: l.x + 6,
  b: l.y + 6,
})
const clear = (a: ReturnType<typeof labelRect>, b: ReturnType<typeof labelRect>) =>
  a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t
describe("the agent's words among the callouts", () => {
  it("share a spot with a callout without either covering the other", () => {
    const agent = { x: 300, y: 300, w: 220, h: 48, visible: true, agent: true }
    const min = label(300, 300)
    const sides = placeLabels([agent, min], view)
    const [a, m] = [agent, min].map((l, i) => labelRect(l, sides[i] ?? { x: "e", y: "n" }))
    expect(a && m && clear(a, m)).toBe(true)
  })

  it("keep off other callouts' dots", () => {
    const agent = { x: 300, y: 300, w: 220, h: 48, visible: true, agent: true }
    // A Max dot right where the agent's words would sit by default (below and to the right).
    const max = label(360, 330)
    const sides = placeLabels([agent, max], view)
    const a = labelRect(agent, sides[0] ?? { x: "e", y: "s" })
    expect(clear(a, dotOf(max))).toBe(true)
    const m = labelRect(max, sides[1] ?? { x: "e", y: "n" })
    expect(clear(m, dotOf(agent))).toBe(true)
  })

  it("sit below and to the right of the pointer when nothing is in the way", () => {
    const agent = { x: 300, y: 300, w: 220, h: 48, visible: true, agent: true }
    expect(placeLabels([agent], view)).toEqual([{ x: "e", y: "s" }])
    expect(labelRect(agent, { x: "e", y: "s" })).toEqual({ l: 315, t: 318, r: 535, b: 366 })
  })
})
