import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { LINEAR_SOLVERS, VersionSchema } from "@loadpath/contracts"
import { currentOs } from "@loadpath/tools"
import { Result, Schema } from "effect"

/*
 * Frozen values: what each checked quantity read the last time someone deliberately accepted it,
 * per platform, in benchmarks/frozen.json. A case passes only when every quantity is within its
 * reference tolerance (the cross-platform check) and, on a platform with frozen values, within
 * the drift band of its frozen value. So a CalculiX or Gmsh upgrade that moves a result by 0.5 %
 * fails even though 0.5 % is well inside a 2 % reference tolerance.
 *
 * Only `bun run bench:bless` writes the file (bless-main.ts), and only with a reason, which goes
 * into the file's history. The bench never freezes anything itself.
 */

export const FROZEN_FILE = resolve(import.meta.dirname, "..", "frozen.json")

/** "darwin-arm64", "linux-x64", "win32-x64": the OS and CPU the numbers were solved on. */
const PlatformSchema = Schema.String.check(Schema.isPattern(/^[a-z0-9]+-[a-z0-9]+$/))
export type Platform = typeof PlatformSchema.Type

/** The platform this process solves on. */
export const thisPlatform = (): Platform => `${currentOs().name}-${process.arch}`

const DaySchema = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))

/** The tools that solved a frozen value: the solver build and the mesher. */
const ToolsSchema = Schema.Struct({
  ccx: Schema.NullOr(VersionSchema),
  linearSolver: Schema.NullOr(Schema.Literals(LINEAR_SOLVERS)),
  gmsh: VersionSchema,
  occ: VersionSchema,
})
export type FrozenTools = typeof ToolsSchema.Type

/** A value nobody can mistake for a reading: finite and not zero (drift is relative to it). */
const FrozenNumber = Schema.Finite.check(
  Schema.makeFilter((x: number) => x !== 0 || "a frozen value must not be zero"),
)

const EntrySchema = Schema.Struct({
  frozen: DaySchema,
  tools: ToolsSchema,
  /** Check id (or a sample's `safetyFactor` and `vonMises`) to its frozen value. */
  values: Schema.Record(Schema.String, FrozenNumber),
})

const PlatformValuesSchema = Schema.Struct({
  cases: Schema.Record(Schema.String, EntrySchema),
  samples: Schema.Record(Schema.String, EntrySchema),
})
type PlatformValues = typeof PlatformValuesSchema.Type

const ChangeSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  check: Schema.NonEmptyString,
  from: Schema.NullOr(Schema.Finite),
  to: Schema.Finite,
})

const HistorySchema = Schema.Struct({
  at: DaySchema,
  platform: PlatformSchema,
  reason: Schema.NonEmptyString,
  tools: ToolsSchema,
  changes: Schema.Array(ChangeSchema),
})

const FrozenFileSchema = Schema.Struct({
  /**
   * How far a quantity may sit from its frozen value on the same platform, relative, with the
   * measurement behind it. At most 0.5 %: a wider band would let a toolchain move a result
   * unnoticed, which is what freezing is for.
   */
  band: Schema.Struct({
    relative: Schema.Finite.check(Schema.isBetween({ minimum: 1e-12, maximum: 0.005 })),
    why: Schema.NonEmptyString,
  }),
  // Plain string keys: a refined key schema would skip a misspelt platform instead of refusing it.
  platforms: Schema.Record(Schema.String, PlatformValuesSchema),
  /** Every bless, oldest first: who changed which values, why, and on which tools. */
  history: Schema.Array(HistorySchema),
})
export type FrozenFile = typeof FrozenFileSchema.Type

const decodeFrozen = (raw: unknown): Result.Result<FrozenFile, string> =>
  Result.mapError(
    Schema.decodeUnknownResult(FrozenFileSchema)(raw, { onExcessProperty: "error" }),
    (e) => e.message,
  )

export const loadFrozen = (path: string = FROZEN_FILE): Result.Result<FrozenFile, string> => {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    return Result.fail(`cannot read ${path}: ${String(error)}`)
  }
  return Result.mapError(decodeFrozen(raw), (message) => `${path}: ${message}`)
}

/** What a suite run is held to: the band and this platform's frozen values (null: none yet). */
export interface FrozenView {
  readonly platform: Platform
  readonly band: number
  readonly values: PlatformValues | null
}

export const viewFor = (file: FrozenFile, platform: Platform): FrozenView => ({
  platform,
  band: file.band.relative,
  values: file.platforms[platform] ?? null,
})

export type Group = keyof PlatformValues

/**
 * Every quantity is read from what CalculiX prints: the `.frd` to 6 significant digits (E12.5),
 * the `.dat` to 7 (E13.6). Round-off between identical runs (another thread count) can flip the
 * last printed digit, so no quantity is held tighter than one unit of its sixth significant digit,
 * the coarser of the two (ccx-beam-tension's 3.79533E-05 once printed as 3.79534E-05).
 */
const PRINTED_DIGITS = 6

/** One unit of the last printed digit of a value of `x`'s size. */
const printedUnit = (x: number): number => {
  const size = Math.abs(x)
  let exponent = Math.floor(Math.log10(size))
  // log10 of an exact power of ten can land just below it.
  if (10 ** (exponent + 1) <= size) exponent += 1
  return 10 ** (exponent - PRINTED_DIGITS + 1)
}

/** Whether `computed` is within the band of `frozen`, or within its last printed digit. */
const holds = (computed: number, frozen: number, band: number): boolean =>
  Math.abs(computed - frozen) <=
  // The 1e-9 keeps a one-digit step, which binary floating point can overshoot, inside.
  Math.max(band * Math.abs(frozen), printedUnit(frozen) * (1 + 1e-9))

/** One quantity against its frozen value. */
interface DriftRow {
  readonly check: string
  /** Null when the quantity has no frozen value on this platform. */
  readonly frozen: number | null
  readonly computed: number | null
  /** (computed − frozen) / |frozen|; null when either is missing. */
  readonly drift: number | null
  readonly pass: boolean
}

export interface Drift {
  readonly rows: readonly DriftRow[]
  /** Why the quantities do not hold their frozen values, in words; empty when they do. */
  readonly reasons: readonly string[]
}

const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(100 * x).toFixed(3)} %`

const toolsLine = (t: FrozenTools) =>
  `CalculiX ${t.ccx ?? "(version unknown)"}${t.linearSolver === null ? "" : ` with ${t.linearSolver}`}, Gmsh ${t.gmsh}, OpenCASCADE ${t.occ}`

const sameTools = (a: FrozenTools, b: FrozenTools) =>
  a.ccx === b.ccx && a.linearSolver === b.linearSolver && a.gmsh === b.gmsh && a.occ === b.occ

/**
 * The quantities of one case (or sample) against their frozen values. A platform with no frozen
 * values at all is not judged (the reference tolerance is the cross-platform check); on one that
 * has some, a case or quantity without a frozen value fails until someone blesses it.
 */
export const judgeDrift = (
  view: FrozenView,
  group: Group,
  id: string,
  computed: readonly { readonly check: string; readonly value: number | null }[],
  tools: FrozenTools | null,
): Drift | null => {
  if (view.values === null) return null
  const entry = view.values[group][id]
  const bless = `bun run bench:bless ${id} --reason "…"`
  if (entry === undefined) {
    return {
      rows: computed.map((c) => ({
        check: c.check,
        frozen: null,
        computed: c.value,
        drift: null,
        pass: false,
      })),
      reasons: [`no frozen values on ${view.platform}; freeze them with ${bless}`],
    }
  }
  const rows = computed.map((c): DriftRow => {
    const frozen = entry.values[c.check] ?? null
    const drift = frozen === null || c.value === null ? null : (c.value - frozen) / Math.abs(frozen)
    return {
      check: c.check,
      frozen,
      computed: c.value,
      drift,
      pass: frozen !== null && c.value !== null && holds(c.value, frozen, view.band),
    }
  })
  const moved = rows.filter((r) => !r.pass)
  if (moved.length === 0) return { rows, reasons: [] }
  const toolsChanged =
    tools !== null && !sameTools(tools, entry.tools)
      ? ` The tools changed since they were frozen on ${entry.frozen}: ${toolsLine(entry.tools)} then, ${toolsLine(tools)} now.`
      : ""
  const reasons = moved.map((r) =>
    r.frozen === null
      ? `${r.check}: no frozen value on ${view.platform}`
      : r.drift === null
        ? `${r.check}: no value to compare with its frozen ${r.frozen}`
        : `${r.check}: ${r.computed} drifted ${pct(r.drift)} from its frozen ${r.frozen}, beyond the ${pct(view.band).slice(1)} band and its last printed digit`,
  )
  return {
    rows,
    reasons: [
      ...reasons.slice(0, -1),
      `${reasons.at(-1) ?? ""}.${toolsChanged} If the change is intended, run ${bless} on ${view.platform}`,
    ],
  }
}

/** One case's or sample's new values, as a bless records them. */
export interface Blessed {
  readonly group: Group
  readonly id: string
  readonly values: Readonly<Record<string, number>>
}

/** A record with its keys in order, so a bless changes only the lines it should. */
const sorted = <V>(record: Readonly<Record<string, V>>): Record<string, V> =>
  Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)))

/**
 * The file with `blessed` frozen for `platform` and one history entry saying why. The reason must
 * say something: a bless is a decision someone can read later, not a reflex.
 */
export const bless = (
  file: FrozenFile,
  options: {
    readonly platform: Platform
    readonly at: string
    readonly reason: string
    readonly tools: FrozenTools
    readonly blessed: readonly Blessed[]
  },
): Result.Result<FrozenFile, string> => {
  const reason = options.reason.trim()
  if (reason.split(/\s+/).length < 3)
    return Result.fail(
      'Say why in a few words with --reason, for example --reason "CalculiX 2.23 moved the tip deflection by 0.4 %".',
    )
  if (options.blessed.length === 0) return Result.fail("Nothing to bless.")
  const before = file.platforms[options.platform] ?? { cases: {}, samples: {} }
  const after = { cases: { ...before.cases }, samples: { ...before.samples } }
  const changes: { id: string; check: string; from: number | null; to: number }[] = []
  for (const b of options.blessed) {
    const old = before[b.group][b.id]
    for (const [check, to] of Object.entries(b.values))
      if (old?.values[check] !== to)
        changes.push({ id: b.id, check, from: old?.values[check] ?? null, to })
    after[b.group][b.id] = { frozen: options.at, tools: options.tools, values: { ...b.values } }
  }
  const next: FrozenFile = {
    ...file,
    platforms: sorted({
      ...file.platforms,
      [options.platform]: { cases: sorted(after.cases), samples: sorted(after.samples) },
    }),
    history: [
      ...file.history,
      { at: options.at, platform: options.platform, reason, tools: options.tools, changes },
    ],
  }
  return decodeFrozen(next)
}
