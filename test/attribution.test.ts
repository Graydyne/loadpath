import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { MATERIAL_SOURCES } from "../packages/contracts/src/material-sources.ts"

// Every asset that is not code says where it came from, under what licence and who made it, in
// ATTRIBUTION.md's "Asset register": pictures, icons, fonts, CAD parts, solver decks and output,
// example studies, benchmark references and the sources the material library cites. A file added
// without an entry fails here, so an origin is written down when it is still known.

const ROOT = join(import.meta.dirname, "..")

/** Files that are assets by their kind. */
const ASSET =
  /\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|svg|ico|icns|mp4|webm|mov|ttf|otf|woff2?|eot|step|stp|iges|igs|stl|brep|msh|vtk|vtu|inp|frd|dat|sta|cvg|nam|log|mmd)$/i
/** Files that are assets by where they are: example studies and benchmark references. */
const PLACED = [/^examples\/.*\.json$/, /^benchmarks\/cases\/[^/]+\/case\.json$/]

interface Entry {
  readonly patterns: readonly string[]
  readonly fields: Readonly<Record<string, string>>
}

/** The register's entries: a line of patterns, then `Source:`, `Licence:` and `Author:` items. */
export const parseRegister = (markdown: string): Entry[] => {
  const start = markdown.indexOf("\n## Asset register\n")
  if (start === -1) throw new Error("ATTRIBUTION.md has no Asset register section")
  const next = markdown.indexOf("\n## ", start + 1)
  const section = markdown.slice(start, next === -1 ? undefined : next)
  return section
    .split(/\n(?=- )/)
    .slice(1)
    .map((block) => {
      const [head = "", ...items] = block.split(/\n {2}- /)
      const fields = Object.fromEntries(
        items.map((item) => {
          const [key = "", ...rest] = item.split(":")
          return [key.trim(), rest.join(":").replace(/\s+/g, " ").trim()]
        }),
      )
      return { patterns: [...head.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ""), fields }
    })
}

/** A register pattern as a regular expression: `*` within a folder, `**` across, `{a,b}`. */
export const globToRegExp = (glob: string): RegExp => {
  let out = ""
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i] ?? ""
    if (c === "*" && glob[i + 1] === "*") {
      out += ".*"
      i += 1
    } else if (c === "*") out += "[^/]*"
    else if (c === "{") out += "(?:"
    else if (c === "}") out += ")"
    else if (c === ",") out += "|"
    else out += c.replace(/[.+?^$()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`^${out}$`)
}

const REQUIRED = ["Source", "Licence", "Author"] as const

/** The assets with no entry, the entries missing a field, and the patterns that match nothing. */
export const registerProblems = (
  assets: readonly string[],
  entries: readonly Entry[],
): string[] => {
  const compiled = entries.flatMap((e) => e.patterns.map((p) => ({ p, re: globToRegExp(p) })))
  return [
    ...assets
      .filter((a) => !compiled.some(({ re }) => re.test(a)))
      .map((a) => `${a}: no entry in ATTRIBUTION.md's Asset register`),
    ...entries.flatMap((e) =>
      REQUIRED.filter((k) => (e.fields[k] ?? "") === "").map(
        (k) => `${e.patterns.join(", ")}: no ${k}`,
      ),
    ),
    ...compiled
      .filter(({ re }) => !assets.some((a) => re.test(a)))
      .map(({ p }) => `${p}: matches no asset`),
  ]
}

/** The repository's assets: tracked or new files (ignored ones skipped), and the material sources. */
const assets = (): string[] =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter((f) => ASSET.test(f) || PLACED.some((re) => re.test(f)))
    .concat(Object.keys(MATERIAL_SOURCES).map((k) => `material-source:${k}`))

describe("every asset has an entry in ATTRIBUTION.md", () => {
  const register = [
    "## Asset register",
    "",
    "- `docs/images/*.png`, `examples/{a,b}.step`",
    "  - Source: drawn for the README",
    "    over two lines",
    "  - Licence: MIT OR Apache-2.0",
    "  - Author: made for Loadpath",
    "- `material-source:x`",
    "  - Source: a handbook",
    "  - Licence: facts",
    "",
    "## Next",
  ].join("\n")

  it("reads entries, and finds assets without one, entries without a field, stale patterns", () => {
    const entries = parseRegister(`# A\n${register}`)
    expect(entries[0]).toEqual({
      patterns: ["docs/images/*.png", "examples/{a,b}.step"],
      fields: {
        Source: "drawn for the README over two lines",
        Licence: "MIT OR Apache-2.0",
        Author: "made for Loadpath",
      },
    })
    expect(
      registerProblems(
        ["docs/images/a.png", "docs/images/tour/b.png", "examples/a.step", "material-source:x"],
        entries,
      ),
    ).toEqual([
      "docs/images/tour/b.png: no entry in ATTRIBUTION.md's Asset register",
      "material-source:x: no Author",
    ])
    expect(registerProblems(["examples/a.step", "material-source:x"], entries)).toContain(
      "docs/images/*.png: matches no asset",
    )
  })

  it("covers every asset, each entry with its source, licence and author", () => {
    const all = assets()
    expect(all.length).toBeGreaterThan(200)
    const entries = parseRegister(readFileSync(join(ROOT, "ATTRIBUTION.md"), "utf8"))
    expect(registerProblems(all, entries)).toEqual([])
  })
})
