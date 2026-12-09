import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Open, readJson } from "./json"
import { type Study, describeEntry, itemLabel, parseStudy, serializeStudy } from "../src"

const ROOT = join(import.meta.dirname, "../../..")
const FIXTURES = join(import.meta.dirname, "fixtures")
const V1 = join(FIXTURES, "bracket-v1.loadpath.json")
/** What saving the v1 fixture wrote in format version 2: now an old file to open. */
const V2 = join(FIXTURES, "bracket-v2.loadpath.json")
/** What saving the v1 fixture wrote in format version 3: now an old file to open. */
const GOLDEN_V3 = join(FIXTURES, "bracket-v3.loadpath.json")
/** What saving the v1, v2 or v3 fixture writes. Regenerate only for a deliberate format change. */
const GOLDEN_V4 = join(FIXTURES, "bracket-v4.loadpath.json")

const Sentences = Schema.Struct({
  history: Schema.Array(Schema.Struct({ sentence: Schema.optionalKey(Schema.String) })),
})

const SKIP = new Set(["node_modules", "dist", "build", "coverage"])

const studyFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith(".")) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return studyFiles(path)
    return name.endsWith(".loadpath.json") ? [path] : []
  })

const parse = (text: string, name = "study"): Study => {
  const r = parseStudy(text, name)
  if (Result.isFailure(r)) throw new Error(`${r.failure.message} ${r.failure.fix}`)
  return r.success
}

describe("study files in the repo", () => {
  const files = studyFiles(ROOT)

  it("include the v1 fixture", () => {
    expect(files.map((f) => relative(ROOT, f))).toContain(relative(ROOT, V1))
  })

  it.each(files.map((f) => [relative(ROOT, f), f]))("%s loads and resaves as v4", (_, path) => {
    const study = parse(readFileSync(path, "utf8"), path)
    const saved = serializeStudy(study)
    expect(JSON.parse(saved)).toMatchObject({ format: "loadpath.study", version: 4 })
    expect(parse(saved)).toEqual(study)
  })
})

describe("version 2 files", () => {
  const v2 = readFileSync(V2, "utf8")
  const study = parse(v2, "bracket-v2.loadpath.json")

  it("open as static studies judged by their saved criteria", () => {
    const old = readJson(Schema.Struct({ criteria: Schema.Unknown }), v2)
    expect(old.criteria).toEqual({ targetSafetyFactor: 2, maxDisplacement: "0.5 mm" })
    expect(study.analysis).toMatchObject({
      type: "static",
      criteria: { targetSafetyFactor: 2, maxDisplacement: { text: "0.5 mm" } },
    })
  })

  it("save as the golden v4 file, as the v1 file they came from does", () => {
    expect(serializeStudy(study)).toBe(readFileSync(GOLDEN_V4, "utf8"))
  })
})

describe("version 3 files", () => {
  const v3 = readFileSync(GOLDEN_V3, "utf8")
  const study = parse(v3, "bracket-v3.loadpath.json")

  it("open with their one material for every body", () => {
    const old = readJson(Schema.Struct({ material: Schema.Unknown }), v3)
    expect(study.materials.default?.command).toEqual(old.material)
    expect(study.materials.bodies).toEqual([])
  })

  it("save as the golden v4 file", () => {
    expect(serializeStudy(study)).toBe(readFileSync(GOLDEN_V4, "utf8"))
  })
})

describe("version 1 files", () => {
  const v1 = readFileSync(V1, "utf8")
  const migrated = parse(v1, "bracket-v1.loadpath.json")

  it("round-trip through v4 to the same study", () => {
    const resaved = serializeStudy(migrated)
    expect(parse(resaved)).toEqual(migrated)
    expect(serializeStudy(parse(resaved))).toBe(resaved)
  })

  it("save as the golden v4 file", () => {
    expect(serializeStudy(migrated)).toBe(readFileSync(GOLDEN_V4, "utf8"))
  })

  it("keep the tree's order and labels: supports, loads, then mesh controls", () => {
    expect(migrated.items.map((i) => `${i.id} ${itemLabel(i)}`)).toEqual([
      "support-1 Bolt holes",
      "support-2 Roller/Slider-2",
      "support-3 Fixed-3",
      "load-1 Force-1",
      "load-3 Gravity-3",
      "load-4 Bearing-4",
      "load-5 Cable",
      "refine-1 Mesh Control-1",
      "refine-2 Mesh Control-2",
    ])
  })

  it("keep every recorded sentence and give an entry saved without one a sentence", () => {
    const old = readJson(Sentences, v1)
    expect(old.history[0]?.sentence).toBeUndefined()
    expect(migrated.history.map(describeEntry)).toEqual([
      "Maya (human): Imported geometry bracket.step",
      ...old.history.slice(1).map((e) => `Claude (agent): ${e.sentence}`),
    ])
  })

  it("give sentences without face ids to entries saved without them", () => {
    const old = readJson(Open({ history: Schema.Array(Open({})) }), v1)
    const unsaid = old.history.map((entry) =>
      Object.fromEntries(Object.entries(entry).filter(([k]) => k !== "sentence")),
    )
    const sentences = parse(JSON.stringify({ ...old, history: unsaid })).history.map(
      (e) => e.sentence,
    )
    expect(sentences).toContain("Named a set of faces: 2 faces")
    expect(sentences.filter((s) => /\bf\d+\b/.test(s))).toEqual([])
  })
})

/** The golden file as an older Loadpath wrote it with "medium", which was the same as "auto". */
const withMedium = (version: 2 | 3) => {
  const file = readJson(
    Open({
      mesh: Open({}),
      history: Schema.Array(Open({ cmd: Open({ cmd: Schema.String }) })),
    }),
    readFileSync(version === 3 ? GOLDEN_V3 : V2, "utf8"),
  )
  return JSON.stringify({
    ...file,
    mesh: { ...file.mesh, size: "medium" },
    history: file.history.map((e) =>
      e.cmd.cmd === "mesh.set" ? { ...e, cmd: { ...e.cmd, size: "medium" } } : e,
    ),
  })
}

describe("files that use the retired medium mesh preset", () => {
  it.each([2, 3] as const)("open as auto from format version %i", (version) => {
    const study = parse(withMedium(version), "medium.loadpath.json")
    expect(study.mesh.size).toEqual({ preset: "auto" })
    const sets = study.history.filter((e) => e.cmd.cmd === "mesh.set")
    expect(sets.length).toBeGreaterThan(0)
    for (const e of sets) expect(e.cmd).toEqual({ cmd: "mesh.set", size: { preset: "auto" } })
  })

  it("save without it", () => {
    const saved = serializeStudy(parse(withMedium(3), "medium.loadpath.json"))
    expect(saved).not.toContain('"medium"')
  })
})
