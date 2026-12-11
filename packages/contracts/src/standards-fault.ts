import { type LoadpathError, loadpathError } from "./errors"
import type { StandardsFileJson } from "./standards"

/*
 * What a fault in a company standards file says to the person who wrote it: one sentence with the
 * field in words and the file's name, never its path. Agents keep the full message (path and
 * dotted field) and `field`.
 */

type Leaf = string | number | boolean | null | undefined

/** Every field of a JSON shape as a dotted name, `[]` standing for any entry of a list. */
type FieldPaths<T, P extends string> =
  NonNullable<T> extends readonly (infer U)[]
    ? P | FieldPaths<U, `${P}[]`>
    : NonNullable<T> extends Leaf
      ? P
      : NonNullable<T> extends object
        ? | P
          | {
              [K in keyof NonNullable<T> & string]-?: FieldPaths<
                NonNullable<T>[K],
                P extends "" ? K : `${P}.${K}`
              >
            }[keyof NonNullable<T> & string]
        : P

export type StandardsField = Exclude<FieldPaths<StandardsFileJson, "">, "">

/**
 * Each field of the file in words, read after "the". `{n}` is the entry's number in its list.
 * Keyed by every field of the schema, so a new field cannot ship without its words.
 */
export const STANDARDS_FIELD_LABELS: { readonly [F in StandardsField]: string } = {
  $schema: "schema hint",
  name: "name",
  version: "version",
  minimumSafetyFactor: "minimum safety factor",
  "minimumSafetyFactor.default": "minimum safety factor",
  "minimumSafetyFactor.static": "minimum safety factor for static studies",
  "minimumSafetyFactor.thermalStress": "minimum safety factor for thermal stress studies",
  "minimumSafetyFactor.buckling": "minimum load factor for buckling studies",
  "minimumSafetyFactor.fatigue": "minimum fatigue safety factor",
  materials: "materials",
  "materials.company": "list of company materials",
  "materials.company[]": "company material {n}",
  "materials.company[].id": "id of company material {n}",
  "materials.company[].name": "name of company material {n}",
  "materials.company[].E": "elastic modulus of company material {n}",
  "materials.company[].nu": "Poisson's ratio of company material {n}",
  "materials.company[].density": "density of company material {n}",
  "materials.company[].yield": "yield strength of company material {n}",
  "materials.company[].ultimate": "ultimate strength of company material {n}",
  "materials.company[].conductivity": "thermal conductivity of company material {n}",
  "materials.company[].expansion": "thermal expansion coefficient of company material {n}",
  "materials.company[].specificHeat": "specific heat of company material {n}",
  "materials.company[].thermalReference": "reference temperature of company material {n}",
  "materials.company[].source": "source of company material {n}",
  "materials.company[].plastic": "stress-strain curve of company material {n}",
  "materials.company[].plastic.points": "points of the stress-strain curve of company material {n}",
  "materials.company[].plastic.points[]":
    "a point of the stress-strain curve of company material {n}",
  "materials.company[].plastic.points[].stress":
    "true stress of a curve point of company material {n}",
  "materials.company[].plastic.points[].strain":
    "plastic strain of a curve point of company material {n}",
  "materials.company[].plastic.source": "source of the stress-strain curve of company material {n}",
  "materials.company[].fatigue": "fatigue data of company material {n}",
  "materials.company[].fatigue.kind": "kind of fatigue data of company material {n}",
  "materials.company[].fatigue.source": "source of the fatigue data of company material {n}",
  "materials.forbid": "list of forbidden materials",
  "materials.forbid[]": "forbidden material {n}",
  require: "required checks",
  "require.meshConvergence": "required mesh-independence check",
  "require.trust": "least trust a result needs",
  mesh: "mesh rules",
  "mesh.maxElementSize": "largest element size",
  report: "report settings",
  "report.company": "company name for reports",
  "report.documentPrefix": "document number prefix",
  "report.checkedBy": "“Checked by” line",
  "report.units": "report units",
  "report.units[]": "report unit system {n}",
}

const isField = (key: string): key is StandardsField => Object.hasOwn(STANDARDS_FIELD_LABELS, key)

/**
 * A field's words from its path in the file (["materials", "company", "0", "E"]): "elastic
 * modulus of company material 1". A field with no words (one the schema does not have) keeps its
 * dotted name, in quotes.
 */
export const standardsFieldWords = (path: readonly string[]): string => {
  let key = ""
  let entry: number | null = null
  for (const segment of path) {
    if (/^\d+$/.test(segment)) {
      key += "[]"
      entry ??= Number(segment) + 1
    } else key = key === "" ? segment : `${key}.${segment}`
  }
  if (!isField(key)) return `“${path.join(".")}”`
  const label = STANDARDS_FIELD_LABELS[key]
  return entry === null ? label.replace(" {n}", "") : label.replace("{n}", String(entry))
}

/** A path's last part: the file's name, all a person needs to find it in their editor. */
export const fileName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/** A fault in a standards file: the error agents get, and the sentence the person reads. */
export interface StandardsFault {
  /** Full message (path, dotted field) for agents; `fix` names the file by its name. */
  readonly error: LoadpathError
  /**
   * The one line the person reads, on the Targets panel, in Settings and in the problems:
   * "Company standards not applied: the minimum safety factor must be a number (it says "two")."
   * The field in words; a file only by its name.
   */
  readonly plain: string
  /** The dotted field ("minimumSafetyFactor.default"), or null when the fault is not one field. */
  readonly field: string | null
}

const pathOf = (error: LoadpathError): readonly string[] | null => {
  const details: unknown = error.details
  if (typeof details !== "object" || details === null || !("path" in details)) return null
  const path = details.path
  return Array.isArray(path) && path.every((p) => typeof p === "string") ? path : null
}

/** "Company standards not applied: <what is wrong>." The one line every place shows. */
export const notApplied = (what: string): string => `Company standards not applied: ${what}.`

/** The decoder's wording of an expectation, in the words of someone editing JSON by hand. */
const expectation = (wants: string): string =>
  wants === "a string" ? "written in double quotes" : wants

/**
 * The person's sentence and fix for a schema fault, from the decoder's message ('field "x" must be
 * a number, got "two".') and the field's path.
 */
export const decodeFault = (error: LoadpathError, file: string): StandardsFault => {
  const name = fileName(file)
  const path = pathOf(error) ?? []
  const field = path.length === 0 ? null : path.join(".")
  const words = standardsFieldWords(path)
  const rest = error.message.replace(/^.*?field "[^"]*"/, "")
  const save = "then save the file."
  const fault = (what: string, fix: string): StandardsFault => ({
    error: loadpathError("StandardsFileInvalid", error.message, fix, error.details),
    plain: notApplied(what),
    field,
  })
  const must = /^ must be (.+?)(?:, got (.+?))?\.$/.exec(rest)
  if (must !== null) {
    const [, wants = "", got] = must
    return fault(
      `the ${words} must be ${expectation(wants)}${got === undefined ? "" : ` (it says ${got})`}`,
      `Make the ${words} ${expectation(wants)} in ${name}, ${save}`,
    )
  }
  const unknown = /^ is not a known field(?:; (did you mean .+))?\.?$/.exec(rest)
  if (unknown !== null)
    return fault(
      `${name} has a field Loadpath does not know, “${path.join(".")}”${unknown[1] === undefined ? "" : ` (${unknown[1].replace(/\?$/, "")})`}`,
      `Remove or rename it in ${name}, ${save} ${error.fix}`,
    )
  if (/^ is required\.$/.test(rest))
    return fault(`the ${words} is missing`, `Add the ${words} to ${name}, ${save}`)
  if (/^ needs at least one entry\.$/.test(rest))
    return fault(
      `the ${words} needs at least one entry`,
      `Add an entry to the ${words} in ${name}, or remove it, ${save}`,
    )
  const said = /^: (.+)$/.exec(rest)
  if (said !== null)
    return fault(
      `the ${words} is wrong (${(said[1] ?? "").replace(/\.$/, "")})`,
      `In ${name}: ${error.fix.replace(/\.?$/, ".")} Then save the file.`,
    )
  return fault(`the ${words} has an error`, `Correct the ${words} in ${name}, ${save}`)
}

/** The person's sentence for a file that is not JSON: where, by line and column. */
export const notJsonFault = (error: LoadpathError, file: string): StandardsFault => {
  const at = /line (\d+) column (\d+)/.exec(error.message)
  const name = fileName(file)
  return {
    error,
    plain: notApplied(
      `${name} is not valid JSON${at === null ? "" : ` (line ${at[1]}, column ${at[2]})`}`,
    ),
    field: null,
  }
}
