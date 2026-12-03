import { describe, expect, it } from "vitest"
import { AGENT_PATH, ENGINEER_PATH, markSvg } from "../src/index"

const fills = (svg: string) => [...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1])

describe("markSvg", () => {
  it("paints the agent bracket in its own colour", () => {
    const svg = markSvg({ tone: "color", inkColor: "currentColor", agentColor: "var(--agent)" })
    expect(svg).toContain(`d="${ENGINEER_PATH}"`)
    expect(svg).toContain(`d="${AGENT_PATH}"`)
    expect(fills(svg)).toEqual(["currentColor", "var(--agent)"])
  })

  it("uses the ink for both brackets in mono", () => {
    const svg = markSvg({ tone: "mono", inkColor: "currentColor" })
    expect(fills(svg)).toEqual(["currentColor", "currentColor"])
  })

  it("sizes the outer svg", () => {
    expect(markSvg({ tone: "mono", inkColor: "#000", size: 16 })).toMatch(
      /^<svg [^>]*width="16" height="16"/,
    )
  })
})
