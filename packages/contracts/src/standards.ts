import { Result, Schema } from "effect"
import type { AnalysisType } from "./analysis"
import { decodeOrError } from "./decode"
import { formatNumber } from "./format"
import { type LoadpathError, loadpathError } from "./errors"
import { FatigueInputSchema } from "./material-fatigue-input"
import { StoredCustomMaterialSchema, THERMAL_MATERIAL_FIELDS } from "./commands/material"
import { impossibleMaterial } from "./material-sanity"
import { type StandardsFault, decodeFault, fileName, notJsonFault } from "./standards-fault"
import { MATERIAL_IDS, PlasticCurveSchema, isMaterialId } from "./materials"
import { DensitySchema, LengthSchema, StressSchema } from "./quantities"
import { issueFromError } from "./schema-util"

/*
 * A company standards file (`loadpath.standards.json`): the engineering rules a team writes down
 * once, which the app and every agent driving it follow. It is decoded here, once, at the
 * boundary; the session finds it by walking up from the study's folder, or the person chooses
 * one. docs/STANDARDS.md says how to write one.
 */

/** The names a standards file is found by, in each folder, in this order. */
export const STANDARDS_FILE_NAMES = ["loadpath.standards.json", "loadpath.standards.jsonc"] as const

/** A minimum safety factor (or buckling load factor): never below 1. */
const Factor = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
  expected: "a number of at least 1, such as 2",
})

/** The analysis types a company minimum applies to, and the criterion it sets in each. */
export const STANDARD_FACTOR_CRITERION = {
  static: "targetSafetyFactor",
  thermalStress: "targetSafetyFactor",
  buckling: "minLoadFactor",
  // The fatigue safety factor at the required life (09-fatigue).
  fatigue: "targetSafetyFactor",
} as const satisfies Partial<Record<AnalysisType, string>>
export type FactorKind = keyof typeof STANDARD_FACTOR_CRITERION

const MinimumSafetyFactorSchema = Schema.Struct({
  /** For every type below that has no number of its own. */
  default: Schema.optionalKey(Factor),
  static: Schema.optionalKey(Factor),
  thermalStress: Schema.optionalKey(Factor),
  /** A buckling study's minimum load factor. */
  buckling: Schema.optionalKey(Factor),
  /** A fatigue study's minimum fatigue safety factor; `default` does not cover it. */
  fatigue: Schema.optionalKey(Factor),
})

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/** One material of the company's library: the values its own specification gives. */
export const CompanyMaterialSchema = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(ID_PATTERN)).annotate({
    expected: 'a short id of lower-case letters, digits and hyphens, such as "nb-6061-t6-plate"',
  }),
  name: Schema.NonEmptyString,
  E: StressSchema,
  nu: StoredCustomMaterialSchema.fields.nu,
  density: DensitySchema,
  yield: StressSchema,
  ultimate: Schema.optionalKey(StressSchema),
  /** Stress-life data with its own source, for fatigue studies. */
  fatigue: StoredCustomMaterialSchema.fields.fatigue,
  /** Conductivity, expansion, specific heat and their temperature, for thermal studies (MA-5). */
  ...THERMAL_MATERIAL_FIELDS,
  /** Where the values come from: the company specification, its revision and table. */
  source: Schema.NonEmptyString,
  /** The true stress-strain curve past yield, with its own source, for studies with plasticity. */
  plastic: Schema.optionalKey(PlasticCurveSchema),
}).check(
  Schema.makeFilter((m) => {
    // The same refusal a custom material gets: no solid has these values (spec 51 M1 to M3).
    const found = impossibleMaterial(m)
    if (found === null) return undefined
    return {
      path: [found.field],
      issue: issueFromError(
        loadpathError(
          "StandardsFileInvalid",
          found.message,
          `Check the unit of ${found.field}: density in g/cm^3 or kg/m^3, E in GPa or MPa.`,
        ),
        m,
      ),
    }
  }),
)
export type CompanyMaterial = typeof CompanyMaterialSchema.Type

const duplicate = (values: readonly string[]): string | undefined =>
  values.find((v, i) => values.indexOf(v) !== i)

const CompanyMaterialsSchema = Schema.Array(CompanyMaterialSchema).check(
  Schema.makeFilter((rows) => {
    const ids = rows.map((r) => r.id)
    const twice = duplicate(ids)
    if (twice !== undefined) return `the id "${twice}" is used by two materials; give each its own.`
    const builtIn = ids.find(isMaterialId)
    if (builtIn !== undefined)
      return `"${builtIn}" is a built-in material's id; give the company's material an id of its own, such as "acme-${builtIn}".`
    const name = duplicate(rows.map((r) => r.name))
    return name === undefined ? undefined : `two materials are named "${name}"; name each its own.`
  }),
)

/** Units a report may be written in. This build writes every report in mm, N and MPa. */
export const REPORT_UNIT_SYSTEMS = ["mm-N-MPa", "m-N-Pa", "in-lbf-psi"] as const
export type ReportUnitSystem = (typeof REPORT_UNIT_SYSTEMS)[number]
export const REPORT_UNITS_WRITTEN: ReportUnitSystem = "mm-N-MPa"
export const REPORT_UNIT_WORDS: { readonly [K in ReportUnitSystem]: string } = {
  "mm-N-MPa": "mm, N and MPa",
  "m-N-Pa": "m, N and Pa",
  "in-lbf-psi": "in, lbf and psi",
}

/** How trusted a result must be: the quality words the verdict uses. */
export const STANDARD_TRUST = ["trusted", "trusted with caveats"] as const
export type StandardTrust = (typeof STANDARD_TRUST)[number]

export const StandardsFileSchema = Schema.Struct({
  /** An editor's schema hint; Loadpath ignores it. */
  $schema: Schema.optionalKey(Schema.String),
  /** "Northbeam Engineering standards". */
  name: Schema.NonEmptyString,
  /** "3", "2026.1": written as a string. */
  version: Schema.NonEmptyString,
  minimumSafetyFactor: Schema.optionalKey(MinimumSafetyFactorSchema),
  materials: Schema.optionalKey(
    Schema.Struct({
      /** The company's own materials, beside the built-in library. */
      company: Schema.optionalKey(CompanyMaterialsSchema),
      /** Built-in materials the company does not allow, by id ("pla"). */
      forbid: Schema.optionalKey(
        Schema.Array(
          Schema.Literals(MATERIAL_IDS).annotate({
            expected: 'a built-in material\'s id, such as "pla"',
          }),
        ),
      ),
    }),
  ),
  require: Schema.optionalKey(
    Schema.Struct({
      /** A mesh-convergence study (study.converge) before a result counts as trusted. */
      meshConvergence: Schema.optionalKey(Schema.Boolean),
      /** The least trust a result may have to meet the standard. */
      trust: Schema.optionalKey(Schema.Literals(STANDARD_TRUST)),
    }),
  ),
  mesh: Schema.optionalKey(
    Schema.Struct({
      /** The largest element size a run may use. */
      maxElementSize: Schema.optionalKey(LengthSchema),
    }),
  ),
  report: Schema.optionalKey(
    Schema.Struct({
      /** Printed in the report's header. */
      company: Schema.optionalKey(Schema.NonEmptyString),
      /** "NB-FEA-": the report's document number starts with it. */
      documentPrefix: Schema.optionalKey(Schema.NonEmptyString),
      /** Print a "Checked by" line to sign. */
      checkedBy: Schema.optionalKey(Schema.Boolean),
      /** The units reports may be written in. */
      units: Schema.optionalKey(Schema.NonEmptyArray(Schema.Literals(REPORT_UNIT_SYSTEMS))),
    }),
  ),
}).annotate({ identifier: "StandardsFile" })
export type StandardsFile = typeof StandardsFileSchema.Type
export type StandardsFileJson = typeof StandardsFileSchema.Encoded

/** Which standards a study or a result was checked against: the file's name, version and sha256. */
export const StandardsStampSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  /** sha256 of the file's bytes, hex. */
  fingerprint: Schema.String,
}).annotate({ identifier: "StandardsStamp" })
export type StandardsStamp = typeof StandardsStampSchema.Type

/** Standards in force: none found, read and applied, or found but unreadable (built-in defaults apply). */
export const StandardsInForceSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("none") }),
  Schema.Struct({
    state: Schema.Literal("applied"),
    /** The file, absolute. */
    path: Schema.String,
    /** True when the person chose it in settings; false when found above the study's folder. */
    chosen: Schema.Boolean,
    stamp: StandardsStampSchema,
    rules: StandardsFileSchema,
  }),
  Schema.Struct({
    state: Schema.Literal("error"),
    path: Schema.String,
    chosen: Schema.Boolean,
    /** For agents: names the file by its path and the field by its dotted name. */
    message: Schema.String,
    /** The dotted field at fault ("minimumSafetyFactor.default"); null when it is not one field. */
    field: Schema.NullOr(Schema.String),
    /** For the person: one sentence, the field in words, the file by its name only. */
    plain: Schema.String,
    fix: Schema.String,
  }),
]).annotate({ identifier: "StandardsInForce" })
export type StandardsInForce = typeof StandardsInForceSchema.Type
export type AppliedStandards = Extract<StandardsInForce, { readonly state: "applied" }>

export const NO_STANDARDS: StandardsInForce = { state: "none" }

/** The standards as the snapshot shows them: what is in force, and what changed since the file. */
export const StandardsSnapshotSchema = Schema.Struct({
  inForce: StandardsInForceSchema,
  /** The standards changed since the study file was saved, in words; null when they did not. */
  changed: Schema.NullOr(Schema.String),
}).annotate({ identifier: "StandardsSnapshot" })
export type StandardsSnapshot = typeof StandardsSnapshotSchema.Type

// ---------------------------------------------------------------------------------------------
// Reading the file

/**
 * JSON with comments (`//`, `/* *\/`) and trailing commas, as JSONC allows, made plain JSON. Text
 * inside strings is left alone; every comment becomes spaces so positions stay where they were.
 */
export const stripJsonc = (text: string): string => {
  let out = ""
  let i = 0
  while (i < text.length) {
    const c = text[i] ?? ""
    const next = text[i + 1] ?? ""
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i)
      const stop = end === -1 ? text.length : end
      out += " ".repeat(stop - i)
      i = stop
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2)
      const stop = end === -1 ? text.length : end + 2
      out += text.slice(i, stop).replace(/[^\n]/g, " ")
      i = stop
    } else {
      out += c
      i += 1
    }
  }
  // A comma followed only by space before a closing bracket.
  return out.replace(/,(\s*[}\]])/g, " $1")
}

const notJson = (file: string, reason: string): LoadpathError =>
  loadpathError(
    "StandardsFileInvalid",
    `The company standards file ${file} is not valid JSON (${reason}).`,
    "Fix the JSON at that place: every key in double quotes, a comma between entries.",
  )

/**
 * Parse and decode a standards file's text. A fault is one error naming the file and the field for
 * agents, and one plain sentence for the person (standards-fault.ts).
 */
export const parseStandards = (
  text: string,
  file: string,
): Result.Result<StandardsFile, StandardsFault> => {
  let raw: unknown
  try {
    raw = JSON.parse(stripJsonc(text))
  } catch (e) {
    return Result.fail(
      notJsonFault(notJson(file, e instanceof Error ? e.message : String(e)), file),
    )
  }
  return Result.mapError(
    decodeOrError(StandardsFileSchema, raw, {
      what: `company standards file ${file}`,
      code: "StandardsFileInvalid",
    }),
    (error) => decodeFault(error, file),
  )
}

// ---------------------------------------------------------------------------------------------
// Words

/** "Northbeam Engineering standards v3". */
export const standardsTitle = (stamp: Pick<StandardsStamp, "name" | "version">): string =>
  `${stamp.name} ${/^\d/.test(stamp.version) ? `v${stamp.version}` : stamp.version}`

/** The line the study panel shows, or null when no standards file was found. */
export const standardsLine = (inForce: StandardsInForce): string | null => {
  switch (inForce.state) {
    case "none":
      return null
    case "applied":
      return `${standardsTitle(inForce.stamp)} apply.`
    case "error":
      return inForce.plain
  }
}

/**
 * What changed since the study file recorded `recorded`, in one sentence; null when nothing did
 * (or the file recorded none and none apply).
 */
export const standardsChange = (
  recorded: StandardsStamp | null,
  inForce: StandardsInForce,
): string | null => {
  if (recorded === null) return null
  const was = standardsTitle(recorded)
  if (inForce.state !== "applied")
    return `This study was last checked against ${was}; no company standards apply now.`
  if (inForce.stamp.fingerprint === recorded.fingerprint) return null
  const now = standardsTitle(inForce.stamp)
  return now === was
    ? `The company standards changed since this study was saved: ${now} was edited.`
    : `The company standards changed since this study was saved: ${was} → ${now}.`
}

type MinimumSafetyFactor = typeof MinimumSafetyFactorSchema.Type

/** Each type's own minimum; `default` covers the stress and buckling types, never fatigue. */
const OWN_MINIMUM: {
  readonly [K in FactorKind]: (m: MinimumSafetyFactor) => number | null
} = {
  static: (m) => m.static ?? m.default ?? null,
  thermalStress: (m) => m.thermalStress ?? m.default ?? null,
  buckling: (m) => m.buckling ?? m.default ?? null,
  fatigue: (m) => m.fatigue ?? null,
}

export const isFactorKind = (type: AnalysisType): type is FactorKind =>
  Object.hasOwn(STANDARD_FACTOR_CRITERION, type)

/** The company's minimum for an analysis type, or null when the standards set none for it. */
export const companyMinimum = (rules: StandardsFile, type: AnalysisType): number | null => {
  const min = rules.minimumSafetyFactor
  if (min === undefined || !isFactorKind(type)) return null
  return OWN_MINIMUM[type](min)
}

/** What a report prints from the standards in force: the company, the document number, a signature. */
export interface ReportCompany {
  readonly company: string | null
  readonly documentPrefix: string | null
  readonly checkedBy: boolean
  /** The standards file's name, "loadpath.standards.json". */
  readonly file: string
}

/** What the standards in force print in a report; null when none apply. */
export const reportCompany = (inForce: StandardsInForce): ReportCompany | null => {
  if (inForce.state !== "applied") return null
  const report = inForce.rules.report
  return {
    company: report?.company ?? null,
    documentPrefix: report?.documentPrefix ?? null,
    checkedBy: report?.checkedBy ?? false,
    file: fileName(inForce.path),
  }
}

const encodeCurve = Schema.encodeSync(PlasticCurveSchema)

/** A company material as the material.assign command that sets it: its values, as written. */
export const companyMaterialCommand = (m: CompanyMaterial) =>
  ({
    cmd: "material.assign",
    custom: {
      name: m.name,
      E: m.E.text,
      nu: m.nu,
      density: m.density.text,
      yield: m.yield.text,
      ...(m.ultimate === undefined ? {} : { ultimate: m.ultimate.text }),
      ...(m.conductivity === undefined ? {} : { conductivity: m.conductivity.text }),
      ...(m.expansion === undefined ? {} : { expansion: m.expansion.text }),
      ...(m.specificHeat === undefined ? {} : { specificHeat: m.specificHeat.text }),
      ...(m.thermalReference === undefined ? {} : { thermalReference: m.thermalReference.text }),
      source: m.source,
      ...(m.plastic === undefined ? {} : { plastic: encodeCurve(m.plastic) }),
      ...(m.fatigue === undefined
        ? {}
        : { fatigue: Schema.encodeSync(FatigueInputSchema)(m.fatigue) }),
    },
  }) as const

/** A company minimum safety factor in words, always with a decimal: "2.0", "2.5", "1,000.0". */
export const minimumWords = (v: number): string =>
  `${formatNumber(v)}${Number.isInteger(v) ? ".0" : ""}`
