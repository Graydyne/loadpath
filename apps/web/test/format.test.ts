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
import { folderName, formatDuration, partDisplayName, tidyPartRefs } from "../src/lib/format"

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
  // Audit #8: "1.25e6 yield" next to "1,204" in one sentence. Never exponent form in the UI.
  it("never write exponent form, and write minus as a true minus", () => {
    expect(formatNumber(1_250_000)).toBe("1,250,000")
    expect(formatNumber(0.0000312)).toBe("0.0000312")
    expect(formatNumber(-0.0000312)).toBe("−0.0000312")
    expect(formatNumber(2e-7)).toBe("0.0000002")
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
  // Audit #8: the headline said "1500 mm" beside "1,204": a quantity groups its thousands, and a
  // number someone else wrote in exponent form reads as plain digits.
  it("group four-digit quantities and spell out exponent form in sentences", () => {
    expect(tidyNumbers("displacement 1234.6 mm against a limit of 1500 mm")).toBe(
      "displacement 1,235 mm against a limit of 1,500 mm",
    )
    expect(tidyNumbers("yield 1.25e6 MPa, size 3.1e-5 mm")).toBe(
      "yield 1,250,000 MPa, size 0.000031 mm",
    )
    expect(tidyNumbers("Run 3 Dec 2026, 12:05")).toBe("Run 3 Dec 2026, 12:05")
  })
})

// "26001" next to "26,001" shipped because components formatted numbers their own way. Components
// format through @loadpath/contracts (the Triad writes SVG coordinates, not text).
describe("number formatting in components", () => {
  it("goes through @loadpath/contracts", () => {
    const raw = files(join(src, "components"))
      .filter((f) => !f.endsWith("Triad.tsx") && !f.includes("/ui/"))
      .flatMap((f) =>
        [
          ...readFileSync(f, "utf8").matchAll(
            /\.toFixed\(|\.toLocaleString\(|\.toLocaleTimeString\(|Intl\.NumberFormat/g,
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
  "packages/viewport/src",
  "packages/text/src",
  "packages/mcp/src",
  "apps/cli/src",
]
/** Files whose format is truly different, with why. */
const ALLOWED: Record<string, string> = {
  "packages/contracts/src/format.ts": "the formatter itself",
  "apps/server/src/pipeline/settled.ts": "rounds only to compare two numbers, never shown",
  "apps/web/src/components/viewport/Triad.tsx": "SVG attribute coordinates, not text",
  "packages/viewport/src/colormap.ts": "legendFormat's tick rule, and CSS gradient stops",
  "packages/viewport/src/plot.ts": "CSS gradient stops, not text",
  "packages/viewport/src/three/part-material.ts": "GLSL float literals, not text",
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

// "21:11" reached a person whose clock reads "9:11 PM", because times were formatted by hand
// with a fixed locale. Every time prints through formatTime (and its siblings) in
// @loadpath/contracts format.ts, in the system's locale, zone and clock style.
const TIME_GUARDED = [...GUARDED, "apps/desktop/src"]
const HAND_TIME =
  /Intl\.DateTimeFormat|\.getHours\(|\.getMinutes\(|\.toTimeString\(|\.toLocaleTimeString\(|\.toLocaleDateString\(|\.toISOString\(\)\.slice|hour12/g

describe("time formatting outside contracts/format.ts", () => {
  it("never formats a time by hand", () => {
    const raw = TIME_GUARDED.flatMap((dir) => files(join(root, dir)))
      .map((f) => f.slice(root.length))
      .filter((f) => f !== "packages/contracts/src/format.ts")
      .flatMap((f) =>
        [...readFileSync(join(root, f), "utf8").matchAll(HAND_TIME)].map((m) => `${f}: ${m[0]}`),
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

// Audit #5: after an agent replaced the geometry from SolidCraft, the title bar, the tree root and
// the activity feed all named the part "l-bracket?t=6&fillet=5" (or the whole solidcraft:// URI).
describe("folderName", () => {
  it("names a folder by its last part, never the full path", () => {
    expect(folderName("/private/tmp/scratch/study")).toBe("study")
    expect(folderName("/Users/maya/Loadpath/")).toBe("Loadpath")
    expect(folderName("C:\\Users\\maya\\Loadpath")).toBe("Loadpath")
  })
})

describe("partDisplayName", () => {
  it("names a file by its file name, without folders", () => {
    expect(partDisplayName("/demo/parts/l-bracket.step")).toEqual({
      name: "l-bracket.step",
      params: null,
    })
    expect(partDisplayName("C:\\parts\\plate.stp").name).toBe("plate.stp")
  })
  it("names a SolidCraft part by its stem and keeps the parameters for hover", () => {
    expect(partDisplayName("solidcraft://l-bracket?t=6&fillet=5")).toEqual({
      name: "l-bracket",
      params: "t 6, fillet 5",
    })
  })
  it("tidies part references inside a sentence someone else wrote", () => {
    expect(tidyPartRefs("Imported solidcraft://l-bracket?t=5&fillet=3")).toBe("Imported l-bracket")
    expect(tidyPartRefs("Imported /demo/l-bracket.step")).toBe("Imported l-bracket.step")
    expect(tidyPartRefs("Set target safety factor 2")).toBe("Set target safety factor 2")
  })
})
