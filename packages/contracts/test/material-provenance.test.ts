import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { MATERIAL_IDS, MATERIAL_SOURCES, type MaterialSource, materialLibrary } from "../src/index"

/*
 * Guards for where library values may come from and what the library may say (spec 50, §10;
 * docs/CLEAN-ROOM.md). A source of a kind outside the allow list, or a trade name in text a
 * person or agent reads, fails here rather than in review.
 */

const ALLOWED_KINDS: readonly MaterialSource["kind"][] = [
  "government",
  "standard-minimum",
  "producer-datasheet",
  "trade-association",
  "open-access-paper",
  "textbook",
]

/** Hosts whose terms forbid compiling their data, or whose licence would bind the library. */
const FORBIDDEN_HOSTS = /matweb|wikipedia|totalmateria|makeitfrom|asminternational/i

const TRADE_NAMES = readFileSync(join(import.meta.dirname, "fixtures/trade-names.txt"), "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l !== "" && !l.startsWith("#"))

const tradeName = new RegExp(`\\b(${TRADE_NAMES.join("|")})\\b`, "i")

describe("material sources", () => {
  it("are all of an allowed kind", () => {
    for (const [id, s] of Object.entries(MATERIAL_SOURCES))
      expect(ALLOWED_KINDS, id).toContain(s.kind)
  })

  it("never point at a database or wiki the library may not copy from", () => {
    for (const [id, s] of Object.entries(MATERIAL_SOURCES)) {
      expect(s.url ?? "", id).not.toMatch(FORBIDDEN_HOSTS)
    }
  })

  it("are each cited by at least one value", () => {
    const cited = new Set(
      MATERIAL_IDS.flatMap((id) => {
        const m = materialLibrary[id]
        return [...Object.values(m.citations), m.fatigueCitation].flatMap((c) =>
          c?.source ? [c.source.short] : [],
        )
      }),
    )
    for (const s of Object.values(MATERIAL_SOURCES)) expect(cited, s.short).toContain(s.short)
  })
})

describe("material trade names", () => {
  it("reads the deny list", () => {
    expect(TRADE_NAMES).toContain("Inconel")
    expect("Nickel alloy 718").not.toMatch(tradeName)
    expect("Inconel 718").toMatch(tradeName)
  })

  it("keeps trade names out of every name, note, summary and citation", () => {
    for (const id of MATERIAL_IDS) {
      const m = materialLibrary[id]
      const shown = [
        m.name,
        m.source,
        ...m.notes,
        ...Object.values(m.citations).map((c) => c.at),
        m.fatigue?.conditions ?? "",
      ]
      for (const text of shown) expect(text, id).not.toMatch(tradeName)
    }
  })
})
