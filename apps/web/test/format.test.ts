import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  formatFactor,
  formatGrowth,
  formatNumber,
  formatPercent,
  plural,
  tidyNumbers,
} from "@loadpath/contracts"
import { formatDuration } from "../src/lib/format"

const ITEM = { one: "item", other: "items" }

describe("plural", () => {
  it("picks the form from the count", () => {
    expect(plural(1, ITEM)).toBe("1 item")
    expect(plural(2, ITEM)).toBe("2 items")
    expect(plural(0, ITEM)).toBe("0 items")
  })
})

// "1 items" and "1 changes" shipped because counts were glued to a fixed noun or an `s`. Every
// counted noun in the UI goes through plural().
const src = fileURLToPath(new URL("../src", import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  )

describe("counted nouns", () => {
  it("never build a plural by hand", () => {
    const handmade = files(join(src, "components")).flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(
          /=== 1 \? "" : "s"|\} (?:items|changes|faces|steps|problems|warnings)\b/g,
        ),
      ].map((m) => `${f.slice(src.length + 1)}: ${m[0]}`),
    )
    expect(handmade).toEqual([])
  })
})

describe("numbers", () => {
  it("group thousands and trim trailing zeros", () => {
    expect(formatNumber(26001)).toBe("26,001")
    expect(formatNumber(1.5)).toBe("1.5")
    expect(formatNumber(0.25)).toBe("0.25")
  })
  // Scientific notation once kept the padding zeros and an ASCII hyphen: "3.120e-5".
  it("trim exponent notation too, and write minus as a true minus", () => {
    expect(formatNumber(1_250_000)).toBe("1.25e6")
    expect(formatNumber(0.0000312)).toBe("3.12e−5")
    expect(formatNumber(-0.0000312)).toBe("−3.12e−5")
    expect(formatNumber(2e-7)).toBe("2e−7")
  })
  it("give safety factors two decimals, big ones none", () => {
    expect(formatFactor(5.4123)).toBe("5.41")
    expect(formatFactor(1240.6)).toBe("1,241")
  })
  it("round percentages and sign growth", () => {
    expect(formatPercent(17.54527950635527)).toBe("18%")
    expect(formatPercent(0.0001)).toBe("< 0.01%")
    expect(formatPercent(0.25)).toBe("0.3%")
    expect(formatGrowth(40)).toBe("+40%")
  })
  it("tidy raw numbers inside server sentences", () => {
    expect(tidyNumbers("26001 elements, 17.54527950635527% growth")).toBe(
      "26,001 elements, 17.55% growth",
    )
  })
})

// "26001" next to "26,001" shipped because components formatted numbers their own way. Components
// format through src/lib/format (the Triad writes SVG coordinates, not text).
describe("number formatting in components", () => {
  it("goes through lib/format", () => {
    const raw = files(join(src, "components"))
      .filter((f) => !f.endsWith("Triad.tsx") && !f.includes("/ui/"))
      .flatMap((f) =>
        [
          ...readFileSync(f, "utf8").matchAll(
            /\.toFixed\(|\.toLocaleString\(|\.toLocaleTimeString\(|Intl\.NumberFormat|\bformatValue\b/g,
          ),
        ].map((m) => `${f.slice(src.length + 1)}: ${m[0]}`),
      )
    expect(raw).toEqual([])
  })
})

// "12.5" in the headline and "13" in the report shipped because the web, the report, the study, the
// server and the solver each formatted numbers their own way. Everything prints through
// @loadpath/contracts format.ts; these primitives appear nowhere else.
const root = fileURLToPath(new URL("../../..", import.meta.url))
const GUARDED = [
  "apps/web/src",
  "apps/server/src",
  "packages/contracts/src",
  "packages/report/src",
  "packages/study/src",
  "packages/solver-calculix/src",
  "packages/viewport/src/headless",
]
/** Files whose format is truly different, with why. */
const ALLOWED: Record<string, string> = {
  "packages/contracts/src/format.ts": "the formatter itself",
  "apps/web/src/components/viewport/Triad.tsx": "SVG attribute coordinates, not text",
}

describe("number formatting outside contracts/format.ts", () => {
  it("never calls toFixed, toPrecision or Intl.NumberFormat", () => {
    const raw = GUARDED.flatMap((dir) => files(join(root, dir)))
      .map((f) => f.slice(root.length))
      .filter((f) => ALLOWED[f] === undefined)
      .flatMap((f) =>
        [
          ...readFileSync(join(root, f), "utf8").matchAll(
            /\.toFixed\(|\.toPrecision\(|Intl\.NumberFormat/g,
          ),
        ].map((m) => `${f}: ${m[0]}`),
      )
    expect(raw).toEqual([])
  })
})

describe("formatDuration", () => {
  it.each([
    [400, "0 s"],
    [41_000, "41 s"],
    [159_000, "2 min 39 s"],
    [120_000, "2 min"],
    [3_900_000, "1 h 5 min"],
  ])("%i ms reads %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text)
  })
})
