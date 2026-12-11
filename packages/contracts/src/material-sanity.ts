import type { CustomMaterial, CustomMaterialJson } from "./commands/material"
import { formatNumber } from "./format"
import {
  FAMILY_RANGES,
  MAX_BAR_WAVE_KM_S,
  MAX_DENSITY_G_CM3,
  MAX_MODULUS_GPA,
  MIN_MODULUS_MPA,
  MIN_PLAUSIBLE_NU,
  NEARLY_INCOMPRESSIBLE_NU,
  type Range,
  type SlipFit,
  type SlipQuantity,
  YIELD_STRAIN,
  slipFactor,
  within,
} from "./material-ranges"
import type { MaterialFamily } from "./material-row-kit"
import { type LibraryMaterial, MATERIAL_IDS, type MaterialId, searchMaterials } from "./materials"
import { slipReading, slipSentence, shownQuantity, typedWords } from "./slip-words"
import { convert, toUnit } from "./unit-table"

/*
 * Whether a custom material's values can be right (spec 51 §3.1). M1 to M3 are impossible for any
 * solid: the command is refused. M4 to M10 are possible but unlikely for what the name says, or
 * for any common material: study.check warns. Each finding names the unit slip that explains it
 * when exactly one does, and then carries the corrected value.
 */

export type MaterialRule = "M1" | "M2" | "M3" | "M4" | "M5" | "M6" | "M7" | "M8" | "M9" | "M10"
export type MaterialField = "E" | "density" | "nu" | "yield"

export interface MaterialFinding {
  readonly rule: MaterialRule
  readonly field: MaterialField
  /** Plain sentences, the fix in the last one. Never a command. */
  readonly message: string
  /** The material with the one slip that explains it corrected, when exactly one does. */
  readonly corrected?: CustomMaterialJson
  /** M4: the library material the name matches, whose cited values are the better fix. */
  readonly library?: MaterialId
}

/** The values the rules read, in the units they are stated in. */
interface Values {
  /** MPa */
  readonly E: number
  readonly nu: number
  /** g/cm³ */
  readonly density: number
  /** MPa */
  readonly yield: number | null
}

/** What the name matches in the library: one row, or families (spec 51 M4, M5). */
type Match =
  | { readonly kind: "row"; readonly row: LibraryMaterial }
  | { readonly kind: "family"; readonly families: readonly MaterialFamily[] }
  | { readonly kind: "none" }

const valuesOf = (m: CustomMaterial): Values => ({
  E: m.E.value,
  nu: m.nu,
  density: toUnit("density", m.density.value, "g/cm^3"),
  yield: m.yield?.value ?? null,
})

/** Words of a family's name, to tell which families a name asks for ("steel" names two). */
const familyWords = (f: MaterialFamily): readonly string[] =>
  f
    .toLowerCase()
    .replace("aluminium", "aluminium aluminum")
    .split(" ")
    .filter((w) => w !== "alloy")

/**
 * The library rows a name matches, by the search people and agents use. One row is that row;
 * several are their families (those the name says, else the most common one). Printed plastics
 * get the general checks only until the engineering plastics' cited rows land (spec 51 S4).
 */
const matchOf = (name: string): Match => {
  const hits = searchMaterials(name).filter((m) => m.family !== "Printed plastic")
  if (hits.length === 0 || searchMaterials(name).length === MATERIAL_IDS.length)
    return { kind: "none" }
  const [only] = hits
  if (hits.length === 1 && only !== undefined) return { kind: "row", row: only }
  const words = name.toLowerCase().split(/[^a-z]+/)
  const present = [...new Set(hits.map((m) => m.family))]
  const named = present.filter((f) => familyWords(f).some((w) => words.includes(w)))
  if (named.length > 0) return { kind: "family", families: named }
  const count = (f: MaterialFamily) => hits.filter((m) => m.family === f).length
  const most = present.reduce((a, b) => (count(b) > count(a) ? b : a))
  return { kind: "family", families: [most] }
}

/** The families' ranges joined, in the units the rules use (MPa, g/cm³). */
const familyRange = (
  families: readonly MaterialFamily[],
  key: "E" | "density" | "nu",
  scale: number,
): Range => ({
  min: Math.min(...families.map((f) => FAMILY_RANGES[f][key].min)) * scale,
  max: Math.max(...families.map((f) => FAMILY_RANGES[f][key].max)) * scale,
})

/** More than this many times off a cited row's value is a different material, or a slip. */
const ROW_FACTOR = 1.5

const rowValue = (row: LibraryMaterial, field: "E" | "density" | "yield"): number | null =>
  field === "density" ? toUnit("density", row.density, "g/cm^3") : row[field]

const offRow = (value: number, cited: number | null): boolean =>
  cited !== null && (value > cited * ROW_FACTOR || value < cited / ROW_FACTOR)

/** Bar wave speed √(E/ρ), km/s, from MPa and g/cm³ (the internal units give mm/s). */
const waveSpeed = (v: Values): number =>
  convert(
    "velocity",
    Math.sqrt(v.E / convert("density", v.density, "g/cm^3", "t/mm^3")),
    "mm/s",
    "km/s",
  )

const isMetal = (match: Match): boolean => match.kind !== "none"

/** Every rule the values break, as [rule, field]: the numbers alone, no words. */
const broken = (v: Values, match: Match): readonly (readonly [MaterialRule, MaterialField])[] => {
  const out: [MaterialRule, MaterialField][] = []
  if (v.density > MAX_DENSITY_G_CM3) out.push(["M1", "density"])
  if (v.E > convert("pressure", MAX_MODULUS_GPA, "GPa", "MPa")) out.push(["M2", "E"])
  if (waveSpeed(v) > MAX_BAR_WAVE_KM_S) out.push(["M3", "density"])
  if (match.kind === "row") {
    for (const field of ["E", "density", "yield"] as const) {
      const value = field === "yield" ? v.yield : v[field]
      if (value !== null && offRow(value, rowValue(match.row, field))) out.push(["M4", field])
    }
  }
  if (match.kind === "family") {
    if (!within(v.E, familyRange(match.families, "E", 1000))) out.push(["M5", "E"])
    if (!within(v.density, familyRange(match.families, "density", 1))) out.push(["M5", "density"])
  }
  if (v.yield !== null && v.yield / v.E > YIELD_STRAIN.max) out.push(["M6", "E"])
  if (v.yield !== null && v.yield / v.E < YIELD_STRAIN.min) out.push(["M7", "yield"])
  if (v.nu >= NEARLY_INCOMPRESSIBLE_NU) out.push(["M8", "nu"])
  if (v.nu < MIN_PLAUSIBLE_NU || (isMetal(match) && !within(v.nu, nuRange(match))))
    out.push(["M9", "nu"])
  if (v.E < MIN_MODULUS_MPA) out.push(["M10", "E"])
  return out
}

const nuRange = (match: Match): Range =>
  match.kind === "row"
    ? FAMILY_RANGES[match.row.family].nu
    : match.kind === "family"
      ? familyRange(match.families, "nu", 1)
      : { min: MIN_PLAUSIBLE_NU, max: NEARLY_INCOMPRESSIBLE_NU }

const QUANTITY: Readonly<Record<"E" | "density" | "yield", SlipQuantity>> = {
  E: "stress",
  density: "density",
  yield: "stress",
}

/** In the units the rules use, from internal units (MPa stays MPa, t/mm³ becomes g/cm³). */
const ruleUnits = (field: "E" | "density" | "yield", internal: number): number =>
  field === "density" ? convert("density", internal, "t/mm^3", "g/cm^3") : internal

/**
 * The slips on `field` after which the material breaks neither `rule` nor any rule on that
 * field. The impossible rules hold for every field, so a slip never lands on an impossible value.
 */
const slipOn = (
  m: CustomMaterial,
  match: Match,
  field: "E" | "density" | "yield",
  rule: MaterialRule,
): SlipFit => {
  const q = field === "yield" ? m.yield : m[field]
  if (q === undefined) return { kind: "none" }
  const v = valuesOf(m)
  return slipFactor(
    q.value,
    (corrected) =>
      !broken({ ...v, [field]: ruleUnits(field, corrected) }, match).some(
        ([r, f]) => f === field || r === rule || r === "M1" || r === "M2" || r === "M3",
      ),
    QUANTITY[field],
  )
}

const encoded = (m: CustomMaterial): CustomMaterialJson => ({
  name: m.name,
  E: m.E.text,
  nu: m.nu,
  density: m.density.text,
  ...(m.yield === undefined ? {} : { yield: m.yield.text }),
  ...(m.printed === undefined ? {} : { printed: m.printed }),
})

/** The finding for `field`'s value, with the slip that explains it and the corrected material. */
const withSlip = (
  m: CustomMaterial,
  field: "E" | "density" | "yield",
  fit: SlipFit,
  finding: { readonly rule: MaterialRule; readonly message: string },
): MaterialFinding => {
  const q = field === "yield" ? m.yield : m[field]
  if (q === undefined) return { ...finding, field }
  const named = slipSentence(q.text, q.value, QUANTITY[field], fit)
  const message = named === "" ? finding.message : `${finding.message} ${named}`
  if (fit.kind !== "one") return { rule: finding.rule, field, message }
  const reading = slipReading(q.text, q.value, QUANTITY[field], fit.slip)
  return {
    rule: finding.rule,
    field,
    message,
    corrected: { ...encoded(m), [field]: reading.text },
  }
}

const FIELD_NAME: Readonly<Record<MaterialField, string>> = {
  E: "E",
  density: "Density",
  yield: "Yield",
  nu: "Poisson's ratio",
}

/**
 * M1 to M3: a value no solid has. The custom-material schema refuses it; study.check reports one
 * saved in an older study as an error (spec 51 S1). Null when the material can exist.
 */
export const impossibleMaterial = (m: CustomMaterial): MaterialFinding | null => {
  const v = valuesOf(m)
  const rules = broken(v, { kind: "none" })
  const density = typedWords(m.density.text)
  const E = typedWords(m.E.text)
  if (rules.some(([r]) => r === "M1"))
    return withSlip(m, "density", slipOn(m, { kind: "none" }, "density", "M1"), {
      rule: "M1",
      message: `No solid is denser than about ${MAX_DENSITY_G_CM3} g/cm³.`,
    })
  if (rules.some(([r]) => r === "M2"))
    return withSlip(m, "E", slipOn(m, { kind: "none" }, "E", "M2"), {
      rule: "M2",
      message: `No solid is stiffer than diamond, about ${formatNumber(MAX_MODULUS_GPA)} GPa.`,
    })
  if (!rules.some(([r]) => r === "M3")) return null
  const message = `A density of ${density} with E of ${E} is stiffer for its weight than any solid.`
  // Usually the density, 1000 times too small; else the modulus.
  const byDensity = slipOn(m, { kind: "none" }, "density", "M3")
  if (byDensity.kind !== "none") return withSlip(m, "density", byDensity, { rule: "M3", message })
  return withSlip(m, "E", slipOn(m, { kind: "none" }, "E", "M3"), { rule: "M3", message })
}

const familyText = (families: readonly MaterialFamily[]): string =>
  families.map((f) => f.toLowerCase()).join(" or ")

const rangeText = (r: Range, unit: string): string =>
  `${formatNumber(r.min)} to ${formatNumber(r.max)} ${unit}`

/** "1000 times more", "about 2.3 times less": a typed value against the cited one. */
const ratioWords = (typed: number, cited: number): string => {
  const more = cited > typed
  const ratio = more ? cited / typed : typed / cited
  const exact = Math.abs(ratio - Math.round(ratio)) < 1e-3 * ratio
  return `${exact ? "" : "about "}${formatNumber(ratio, exact ? 4 : 2)} times ${more ? "more" : "less"}`
}

const M4_QUANTITY = { E: "stress", density: "density", yield: "stress" } as const

/** M4: a value far from the cited row the name matches. */
const rowFinding = (
  m: CustomMaterial,
  match: Match & { readonly kind: "row" },
  field: "E" | "density" | "yield",
): MaterialFinding => {
  const q = field === "yield" ? m.yield : m[field]
  const cited = match.row[field]
  if (q === undefined || cited === null) throw new Error(`M4 on ${field} needs both values`)
  const citedWords = shownQuantity(cited, M4_QUANTITY[field])
  const fit = slipOn(m, match, field, "M4")
  // A slip that explains it is named by its factor: "1000 times more", not "about 990 times".
  const how =
    fit.kind === "one"
      ? `${formatNumber(Math.max(fit.slip.factor, 1 / fit.slip.factor))} times ${fit.slip.factor > 1 ? "more" : "less"}`
      : ratioWords(ruleUnits(field, q.value), ruleUnits(field, cited))
  const instead =
    fit.kind === "one"
      ? `, or enter ${slipReading(q.text, q.value, M4_QUANTITY[field], fit.slip).words.replace(/ \(.*\)$/, "")}`
      : ""
  return {
    rule: "M4",
    field,
    message: `${FIELD_NAME[field]} is ${typedWords(q.text)}. The library's ${match.row.name} has ${citedWords}, ${how}. Use the library material${instead}.`,
    library: match.row.id,
  }
}

/** M5: E or density outside the range of the families the name matches. */
const familyFinding = (
  m: CustomMaterial,
  match: Match & { readonly kind: "family" },
  field: "E" | "density",
): MaterialFinding => {
  const range =
    field === "E"
      ? rangeText(familyRange(match.families, "E", 1), "GPa")
      : rangeText(familyRange(match.families, "density", 1), "g/cm³")
  const q = m[field]
  return withSlip(m, field, slipOn(m, match, field, "M5"), {
    rule: "M5",
    message: `${FIELD_NAME[field]} is ${typedWords(q.text)}, outside the ${range} of ${familyText(match.families)}.`,
  })
}

const percent = (strain: number): string => `${formatNumber(strain * 100, 2)} %`

/**
 * M4 to M10: values a solid can have but this one probably does not: far from the library row
 * its name matches, outside its family, or a combination no common material has. Warnings: a
 * person may mean an unusual value.
 */
export const implausibleMaterial = (m: CustomMaterial): readonly MaterialFinding[] => {
  const match = matchOf(m.name)
  const v = valuesOf(m)
  const E = typedWords(m.E.text)
  const yieldText = m.yield === undefined ? "" : typedWords(m.yield.text)
  const nu = formatNumber(m.nu, 3)
  return broken(v, match).flatMap(([rule, field]): MaterialFinding[] => {
    switch (rule) {
      case "M1":
      case "M2":
      case "M3":
        return []
      case "M4":
        return match.kind === "row" && field !== "nu" ? [rowFinding(m, match, field)] : []
      case "M5":
        return match.kind === "family" && (field === "E" || field === "density")
          ? [familyFinding(m, match, field)]
          : []
      case "M6":
        return [
          withSlip(m, "E", slipOn(m, match, "E", "M6"), {
            rule,
            message: `Yield is ${yieldText} and E is ${E}: the part would stretch ${percent((v.yield ?? 0) / v.E)} before yielding, as rubber does.`,
          }),
        ]
      case "M7":
        return [
          withSlip(m, "yield", slipOn(m, match, "yield", "M7"), {
            rule,
            message: `Yield is ${yieldText} and E is ${E}: it would yield at a strain of ${percent((v.yield ?? 0) / v.E)}, earlier than any metal or plastic.`,
          }),
        ]
      case "M8":
        return [
          {
            rule,
            field,
            message: `Poisson's ratio ${nu} is nearly incompressible. These elements give unreliable stress there. Use ${NEARLY_INCOMPRESSIBLE_NU} or less unless the material is rubber-like, which a linear analysis does not model well.`,
          },
        ]
      case "M9":
        return [nuFinding(m, match)]
      case "M10":
        return [
          withSlip(m, "E", slipOn(m, match, "E", "M10"), {
            rule,
            message: `E is ${E}, softer than rubber.`,
          }),
        ]
    }
  })
}

/** M9: a ratio near zero (0.03 is usually 0.3), or a metal's outside its family's. */
const nuFinding = (m: CustomMaterial, match: Match): MaterialFinding => {
  const nu = formatNumber(m.nu, 3)
  const range = nuRange(match)
  const tenfold = m.nu * 10
  const corrected =
    m.nu < MIN_PLAUSIBLE_NU && within(tenfold, range) && tenfold < NEARLY_INCOMPRESSIBLE_NU
      ? { ...encoded(m), nu: Number(formatNumber(tenfold, 3)) }
      : undefined
  const message =
    m.nu < MIN_PLAUSIBLE_NU
      ? `Poisson's ratio ${nu} is cork-like; metals are 0.25 to 0.37 and plastics 0.33 to 0.45.${corrected === undefined ? "" : ` ${nu} looks like ${formatNumber(tenfold, 3)} mistyped.`}`
      : `Poisson's ratio ${nu} is outside the ${formatNumber(range.min)} to ${formatNumber(range.max)} of ${match.kind === "row" ? match.row.family.toLowerCase() : match.kind === "family" ? familyText(match.families) : "metals"}. Check it.`
  return { rule: "M9", field: "nu", message, ...(corrected === undefined ? {} : { corrected }) }
}
