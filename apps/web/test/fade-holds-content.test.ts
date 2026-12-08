import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// The activity pill faded out on `data-[shown=false]:opacity-0` and dropped its sentence on the
// same `shown`, so the README demos showed an empty box fading for 200ms. A box that fades out on
// a state reads that state through useExiting (components/common/useExiting), which keeps its
// content until the fade has finished.
const SRC = join(__dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : n.endsWith(".tsx") ? [p] : []
  })

/** Each `className=` in a file, every string in it read as one element's class list. */
const classNamesIn = (src: string): string[] =>
  [...src.matchAll(/className=/g)].map((m) => {
    const start = (m.index ?? 0) + "className=".length
    if (src[start] !== "{") return /^"[^"]*"/.exec(src.slice(start))?.[0] ?? ""
    let depth = 0
    for (let i = start; i < src.length; i++) {
      depth += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0
      if (depth === 0) return src.slice(start, i + 1)
    }
    return ""
  })

/** Class lists that ease opacity and turn it to 0 under a data-attribute state. */
export const stateFadesIn = (src: string): string[] =>
  classNamesIn(src).flatMap((attr) => {
    const tokens = [...attr.matchAll(/"([^"]*)"|`([^`]*)`/g)].flatMap((m) =>
      (m[1] ?? m[2] ?? "").split(/\s+/),
    )
    const eases = tokens.some((t) =>
      /(^|:)transition(-opacity|-\[[^\]]*opacity[^\]]*\]|-all)?$/.test(t),
    )
    return eases ? tokens.filter((t) => /(^|:)data-\[[^\]]+\]:opacity-0$/.test(t)) : []
  })

describe("a box that fades out on a state", () => {
  it("finds a state fade on one element, its classes in one string or several", () => {
    expect(
      stateFadesIn('<p className="transition-opacity data-[shown=false]:opacity-0" />'),
    ).toEqual(["data-[shown=false]:opacity-0"])
    const split = `<B className={cn("h-9", { a: 1 }, "transition-[opacity,color]", "data-[open=false]:opacity-0")} />`
    expect(stateFadesIn(split)).toEqual(["data-[open=false]:opacity-0"])
    expect(stateFadesIn('<p className="data-[shown=false]:opacity-0" />')).toEqual([])
    expect(
      stateFadesIn('<p className="transition-opacity opacity-0 data-hovering:opacity-100" />'),
    ).toEqual([])
    // Two elements: the transition on one, the fade on the other.
    expect(
      stateFadesIn('<p className="transition-opacity" /><p className="data-[a=b]:opacity-0" />'),
    ).toEqual([])
  })

  it("keeps its content until the fade has finished (useExiting)", () => {
    const missing = files(SRC).flatMap((f) => {
      const src = readFileSync(f, "utf8")
      const fades = stateFadesIn(src)
      return fades.length > 0 && !/\buseExiting\(/.test(src)
        ? [`${f.slice(SRC.length + 1)}: ${fades.join(", ")}`]
        : []
    })
    expect(missing).toEqual([])
  })
})
