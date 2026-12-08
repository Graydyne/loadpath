import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// The activity pill had `duration-200` beside `data-[settling=true]:transition-[min-width]`. The
// bare duration set no property, and CSS's default transition-property is `all`, so every width
// change eased, the pill's growth too, and the sentence was cut while it caught up. DESIGN.md says
// never `transition: all`: a duration (or ease) comes with a transition property under the same
// variants.
const SRC = join(__dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

const variantsOf = (t: string) => t.slice(0, t.lastIndexOf(":") + 1)

/** Class strings with a `duration-*` or `ease-*` whose variants have no `transition*` class. */
export const bareDurationsIn = (src: string): string[] =>
  [...src.matchAll(/"([^"]*)"|`([^`]*)`/g)].flatMap((m) => {
    const text = m[1] ?? m[2] ?? ""
    // CSS written as a string ("animation: x 1s ease-in-out;") is not a class list.
    if (/[;{]/.test(text)) return []
    const tokens = text.split(/\s+/)
    // tw-animate-css's enter and exit animations take duration-* for their own animation.
    if (tokens.some((t) => /(^|:)(animate-|fade-|zoom-|slide-)/.test(t))) return []
    const transitioned = new Set(
      tokens.filter((t) => /(^|:)transition(-|$)/.test(t)).map(variantsOf),
    )
    return tokens.filter(
      (t) =>
        /(^|:)(duration|ease)-/.test(t) &&
        !/(^|:)transition-none$/.test(t) &&
        // A property set with no variant holds under every variant.
        !transitioned.has("") &&
        !transitioned.has(variantsOf(t)),
    )
  })

describe("transition property", () => {
  it("catches a duration with no property under its variants", () => {
    expect(bareDurationsIn('"flex duration-200 data-[a=true]:transition-[min-width]"')).toEqual([
      "duration-200",
    ])
    expect(bareDurationsIn('"transition-opacity duration-150 ease-out"')).toEqual([])
    expect(
      bareDurationsIn('"data-[a=true]:transition-[min-width] data-[a=true]:duration-200"'),
    ).toEqual([])
    expect(bareDurationsIn('"animate-in fade-in-0 duration-100"')).toEqual([])
  })

  it("never leaves a duration to ease every property", () => {
    const hits = files(SRC).flatMap((f) =>
      bareDurationsIn(readFileSync(f, "utf8")).map((h) => `${f.slice(SRC.length + 1)}: ${h}`),
    )
    expect(hits).toEqual([])
  })
})
