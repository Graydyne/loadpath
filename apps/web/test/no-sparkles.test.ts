import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// The live demo had sparkles on every agent row, in the title bar and in the activity pill: the
// stock "AI" look. The agent is one quiet dot (common/AgentMark). The icon module still maps
// `agent` to lucide's sparkle; nothing outside it may draw that icon. The DOM rule `no-sparkles`
// (gallery/design-rules.ts) catches a sparkle that arrives any other way.
const SRC = join(__dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

export const sparkleUsesIn = (src: string): string[] =>
  [
    ...src.matchAll(
      /name=(?:"agent"|\{[^}]*"agent"[^}]*\})|icon:\s*"agent"|glyph:\s*"agent"|<Sparkles?\b/g,
    ),
  ].map((m) => m[0])

describe("sparkles", () => {
  it("are caught when written", () => {
    expect(sparkleUsesIn('<Icon name="agent" size="sm" />')).toHaveLength(1)
    expect(sparkleUsesIn('<Icon name={agent ? "agent" : "person"} />')).toHaveLength(1)
    expect(sparkleUsesIn('{ label: "Connect", icon: "agent" }')).toHaveLength(1)
    expect(sparkleUsesIn('kind: "agent"')).toHaveLength(0)
  })

  it("are drawn nowhere outside the icon module", () => {
    const hits = files(SRC)
      .filter((f) => !f.includes("/components/icon/"))
      .flatMap((f) => sparkleUsesIn(readFileSync(f, "utf8")).map((h) => `${f}: ${h}`))
    expect(hits).toEqual([])
  })
})
