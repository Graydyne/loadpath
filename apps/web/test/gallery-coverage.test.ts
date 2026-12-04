import { readdirSync, readFileSync, existsSync } from "node:fs"
import { basename, join } from "node:path"
import { describe, expect, it } from "vitest"
import { EXEMPT, UNIONS } from "../src/gallery/coverage"

// "Has every state been checked against the design?" is answered by the /states gallery only if
// the gallery has every state. This fails when a component file or a state-union member has no
// entry. Entries are read from the area files' `component: "…"` and `state: "…"` literals.

const src = join(import.meta.dirname, "../src")
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)],
  )

const components = files(join(src, "components"))
  .filter(
    (f) => /\.tsx?$/.test(f) && !f.includes("/components/ui/") && !f.includes("/components/icon/"),
  )
  .map((f) => basename(f).replace(/\.tsx?$/, ""))

const areaDir = join(src, "gallery/areas")
const entries = (existsSync(areaDir) ? files(areaDir) : [])
  .filter((f) => /\.tsx?$/.test(f))
  .flatMap((f) => {
    const text = readFileSync(f, "utf8")
    // Each entry object names its component before its state.
    return [...text.matchAll(/component:\s*"([^"]+)"[\s\S]*?state:\s*"([^"]+)"/g)].map((m) => ({
      component: m[1] ?? "",
      state: m[2] ?? "",
    }))
  })

describe("the /states gallery covers", () => {
  it("every component file, or says where it is seen instead", () => {
    const shown = new Set(entries.map((e) => e.component))
    const missing = components.filter((c) => !shown.has(c) && !(c in EXEMPT))
    expect(missing, "components with no gallery entry (add one in src/gallery/areas)").toEqual([])
  })

  it("every member of each state union", () => {
    const missing = UNIONS.flatMap((u) =>
      u.members
        .filter(
          (m) =>
            !entries.some(
              (e) =>
                e.component === u.component &&
                (e.state === m || [" ", ",", ":"].some((sep) => e.state.startsWith(m + sep))),
            ),
        )
        .map((m) => `${u.component} ${u.union}.${m}`),
    )
    expect(missing, "union members with no gallery entry").toEqual([])
  })
})
