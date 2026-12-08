import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import * as prettier from "prettier"
import { describe, expect, it } from "vitest"

// Study files and the web app's demo geometry are written by Loadpath as JSON.stringify(…, null,
// 2), and golden tests compare them byte for byte. Prettier reads .prettierignore only from the
// folder it runs in, so a `prettier --write` inside a package once reformatted one. Its config
// applies from every folder: .prettierrc.json formats these files with the json-stringify parser,
// which prints what Loadpath writes, so Prettier leaves them as they are wherever it runs.

const ROOT = join(import.meta.dirname, "..")
const SKIP = new Set(["node_modules", ".git", ".tools", "dist", "out", ".local"])

const generated = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? SKIP.has(e.name)
        ? []
        : generated(join(dir, e.name))
      : e.name.endsWith(".loadpath.json")
        ? [join(dir, e.name)]
        : [],
  )

// The README heroes' renders record their run and frame as JSON.stringify writes them too.
const HERO_RENDERS = ["docs/hero/src/render", "docs/hero/src/link/render"].flatMap((dir) =>
  readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith(".json"))
    .map((f) => join(ROOT, dir, f)),
)

const FILES = [
  ...generated(ROOT),
  join(ROOT, "apps/web/src/client/mock/l-bracket.index.json"),
  ...HERO_RENDERS,
]

describe("files Loadpath writes byte for byte", () => {
  it("finds them", () => {
    expect(FILES).toContain(join(ROOT, "examples/robot-arm-link.loadpath.json"))
  })

  it.each(FILES.map((f) => [relative(ROOT, f), f]))(
    "%s is formatted as JSON.stringify writes it, from any folder",
    async (_, file) => {
      const options = await prettier.resolveConfig(file)
      expect(options?.parser).toBe("json-stringify")
      const text = readFileSync(file, "utf8")
      expect(await prettier.format(text, { ...options, filepath: file })).toBe(
        `${JSON.stringify(JSON.parse(text), null, 2)}\n`,
      )
    },
  )
})
