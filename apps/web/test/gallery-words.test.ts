import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// The verdict fixtures said "the inside face of hole3", a handle for commands that the app never
// shows a person (packages/study/test/places.test.ts): pictures of the gallery showed words no
// one would read. A place in a fixture is in the words the app gives it.
const GALLERY = join(import.meta.dirname, "../src/gallery")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

/** Places in quotes that name a feature by its handle: "the bore of hole3". */
const handlePlaces = (src: string): string[] =>
  [...src.matchAll(/"[Tt]he [^"\n]*\b(?:hole|boss|pocket|bolts|slot|fillet)\d+[^"\n]*"/g)].map(
    (m) => m[0],
  )

describe("places in the gallery", () => {
  it("finds a place named by its handle", () => {
    expect(handlePlaces('region: "the inside face of hole3"')).toHaveLength(1)
    expect(handlePlaces('target: "hole3", region: "the bore of the right hole"')).toEqual([])
  })

  it("are said as the app says them", () => {
    const hits = files(GALLERY).flatMap((f) =>
      handlePlaces(readFileSync(f, "utf8")).map((h) => `${relative(GALLERY, f)}: ${h}`),
    )
    expect(hits).toEqual([])
  })
})
