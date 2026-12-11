import { readFileSync, readdirSync, existsSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { type Command, decodeCommand } from "@loadpath/contracts"
import { LOAD_STUDY } from "@loadpath/study"
import { Result, Schema } from "effect"
import { SOURCE_NOTE, referenceDisplacement } from "./calculix-tests.ts"
import { type Reference, evaluateReference } from "./formulas.ts"
import { GRADES, type Grade } from "./grade.ts"

/*
 * Benchmark cases live in `benchmarks/cases/<id>/case.json`. This module is the boundary: it reads
 * every case file, decodes it, decodes every command of its script with the product's own command
 * decoder, and computes each reference value from its formula (or reads it from CalculiX's test
 * suite). Everything past this point works on
 * typed, validated cases.
 */

export const CASES_DIR = resolve(import.meta.dirname, "..", "cases")

/**
 * Pass tolerances from the PRD (Verification and trust): displacement within 2 %, stress within
 * 5 %, cross-checks against CalculiX within 3 %. A case cannot choose its own tolerance.
 */
export const TOLERANCE = {
  displacement: 0.02,
  stress: 0.05,
  // A stress whose reference is read from a design chart or its curve fit (Peterson's stress
  // concentration factors): the fits reproduce the charts to a few per cent and the charts come
  // from photoelastic and early numerical work, so the reference itself is good to about 10 %.
  // The formula, not the case, says it is a chart (`chart` in formulas.ts).
  chartStress: 0.1,
  crossCheck: 0.03,
  // A natural frequency (√(K/M)) and a buckling factor are whole-part stiffness results, read
  // without stress recovery, so they are held to the displacement tolerance.
  frequency: 0.02,
  loadFactor: 0.02,
  // The supports' total against the applied resultant: held to the equilibrium check's limit.
  force: 0.001,
  // Contact (assemblies spec 05 §9, PRD bolted assemblies §9). Hertz: contact radius and approach
  // within 5 %, peak pressure within 10 %. The area goes as the radius squared, so 5 % on the
  // radius is 10 % on the area the summary reports.
  contactLength: 0.05,
  contactArea: 0.1,
  contactPressure: 0.1,
  // A patch test passes uniform pressure across non-matching meshes exactly; 0.5 % allows the
  // round-off of the penalty's overlap only (p / K ≈ 1e-6 of an element at these loads).
  patchPressure: 0.005,
  // Whether a run gave numbers or was refused, and whether a pair opened: exact.
  outcome: 0,
  // A connector's force and moment, and a bolt's stress, against statics (assemblies spec 08,
  // section 9): 0.5% on a force, 5% on a bolt's bending moment, 1% on its stress.
  connectorForce: 0.005,
  connectorMoment: 0.05,
  boltStress: 0.01,
  // Heat (docs/specs/study-types/00 §3): a temperature within 2 % of the case's temperature span
  // (°C has an arbitrary zero, so a share of 80 °C means nothing), the heat through a boundary
  // within 2 %, like a reaction read from the field.
  temperature: 0.02,
  heat: 0.02,
  // A bolt's stretch between its head and nut against its shank's FL/(EA), 1% (spec 08).
  connectorStretch: 0.01,
  // Each bolt's share of a group's load against rigid-plate statics, 2% (spec 08): the bolts'
  // own bending takes a little of a moment, which rigid-plate statics leaves out.
  boltGroupForce: 0.02,
  // Fatigue (study-types spec 09 §9). A fatigue safety factor is a ratio of stresses: the stress
  // tolerance. Life and Miner's damage go as the stress to the power k (k is 8 to 13 for the
  // curves in the cases), so they are held to the same 5 % only on uniformly stressed bars, where
  // the solved stress is exact to well under 0.1 %; a case at a stress concentration checks its
  // fatigue safety factor instead.
  fatigueFactor: 0.05,
  life: 0.05,
  damage: 0.05,
  // A preloaded joint (assemblies spec 09 §9): the preload reached, the clamp force and the
  // statics identity F_bolt − F_clamp = F_ext within 0.5%; the model's joint constant against the
  // textbook frustum estimate within 30%, stated as a cross-check.
  jointForce: 0.005,
  jointConstant: 0.3,
  // Nonlinear static (PRD H10). A peak plastic strain follows from the stress through the curve,
  // so it is held to the stress tolerance; a limit load is the yield stress carried over a whole
  // section, a stress resultant, held to the same 5%.
  plasticStrain: 0.05,
  limitLoad: 0.05,
} as const

export type QuantityKind = keyof typeof TOLERANCE

/** Every quantity kind, for a pending case's checks to name the tolerance they will be held to. */
const QUANTITY_KINDS = Object.keys(TOLERANCE) as [QuantityKind, ...QuantityKind[]]

/** PRD tiers: 1 textbook solutions, 2 industry benchmarks, 3 cross-checks against other solvers. */
export type Tier = 1 | 2 | 3

export interface LoadContext {
  /** The extracted CalculiX test folder, or null when those references are not available. */
  readonly calculixTests: string | null
}

const Vec3 = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
export type Vec3 = readonly [number, number, number]

/**
 * What a check reads from `results.probe` at its point: the displacement projected on a direction,
 * or a stress measure. The field decides the quantity kind and so the tolerance.
 */
const FieldSchema = Schema.Union([
  Schema.Struct({ displacement: Vec3 }),
  // A contact approach: the displacement along a direction, held to the Hertz tolerance.
  Schema.Struct({ approach: Vec3 }),
  Schema.Literals(["principalMax", "principalMin", "vonMises"]),
  // A heat study's temperature at the point, °C.
  Schema.Literal("temperature"),
])
export type Field = typeof FieldSchema.Type

const kindOf = (field: Field): QuantityKind =>
  field === "temperature"
    ? "temperature"
    : typeof field === "string"
      ? "stress"
      : "approach" in field
        ? "contactLength"
        : "displacement"

/**
 * A number the summary reports for the whole part, read from results.summary, not probed at a
 * point: `f1` the first elastic frequency (Hz), `bf` the first buckling load factor, `reaction`
 * the magnitude of the supports' total force (N).
 */
const MetricSchema = Schema.Literals([
  "f1",
  "bf",
  "reaction",
  // Summed over the summary's contact pairs (interfaces[].contact): N, N, mm², MPa.
  "contactNormal",
  "contactShear",
  "contactArea",
  "contactPeakPressure",
  "patchPeakPressure",
  // Heat: the hottest and coldest temperature (°C), the heat in (W, the sum of the boundaries that
  // let heat in), and a transient's hottest point at `time` (°C, between its solved instants).
  "tmax",
  "tmin",
  "heatIn",
  "tmaxAt",
  // 1 or 0: the run gave numbers; it was refused; a contact pair opened; a free pair overlapped.
  "trusted",
  "refused",
  "contactOpen",
  "freeOverlap",
  // A fatigue study's life at the governing spot (cycles), fatigue safety factor and Miner's sum.
  "life",
  "fatigueFactor",
  "damage",
  // 1 or 0: a preloaded joint separated; none did; the verdict failed; it gave no verdict.
  "jointSeparated",
  "jointClosed",
  "verdictFails",
  "verdictUnchecked",
  // Nonlinear static: the share of the load applied when the solve ended (a limit load over the
  // load asked for), the peak plastic strain, the permanent set after unloading (mm), whether a
  // linear run was flagged for large rotation, and whether the verdict was Yields locally.
  "loadReached",
  "plasticStrainPeak",
  "permanentSet",
  "rotationFlagged",
  "verdictYieldsLocally",
])
export type Metric = typeof MetricSchema.Type

const METRIC_KIND: { readonly [M in Metric]: QuantityKind } = {
  f1: "frequency",
  bf: "loadFactor",
  reaction: "force",
  contactNormal: "force",
  contactShear: "force",
  contactArea: "contactArea",
  contactPeakPressure: "contactPressure",
  patchPeakPressure: "patchPressure",
  tmax: "temperature",
  tmin: "temperature",
  heatIn: "heat",
  tmaxAt: "temperature",
  trusted: "outcome",
  refused: "outcome",
  contactOpen: "outcome",
  freeOverlap: "outcome",
  life: "life",
  fatigueFactor: "fatigueFactor",
  damage: "damage",
  jointSeparated: "outcome",
  jointClosed: "outcome",
  verdictFails: "outcome",
  verdictUnchecked: "outcome",
  loadReached: "limitLoad",
  plasticStrainPeak: "plasticStrain",
  permanentSet: "displacement",
  rotationFlagged: "outcome",
  verdictYieldsLocally: "outcome",
}

const ReferenceSchema = Schema.Struct({ formula: Schema.NonEmptyString, args: Schema.Unknown })

/**
 * A reference read from CalculiX's own test suite: the mean of one displacement component of a
 * deck's .dat.ref over its printed nodes on a coordinate plane. Compared within the tier 3
 * tolerance (3 %), since it is another solver's answer rather than a closed form.
 */
const CalculixReferenceSchema = Schema.Struct({
  calculix: Schema.Struct({
    deck: Schema.String.check(Schema.isPattern(/^[a-z0-9]+$/)),
    plane: Schema.Struct({ axis: Schema.Literals(["x", "y", "z"]), value: Schema.Finite }),
    component: Schema.Literals([1, 2, 3]),
  }),
})
type CalculixReferenceSpec = typeof CalculixReferenceSchema.Type

/**
 * A reference value published in another code's validation manual (e.g. code_aster's V-series),
 * converted to Loadpath's units. `published` is the value as printed and `scale` the unit
 * conversion (1000 for m to mm), so the transcription can be checked against the document.
 */
const DocumentedReferenceSchema = Schema.Struct({
  documented: Schema.Struct({
    published: Schema.Finite,
    scale: Schema.Finite,
    text: Schema.NonEmptyString,
    source: Schema.NonEmptyString,
  }),
})

/**
 * A check along a straight path, read with one `results.list` from `at` to `to`: at every point
 * the formula argument `radius.arg` is the point's distance from the axis through the origin
 * along `radius.axis`, so a closed form in r (Lamé's wall) is checked across the section, not
 * only at its surfaces. The check holds at its worst point.
 */
const AlongSchema = Schema.Struct({
  to: Vec3,
  points: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 501 })),
  radius: Schema.Struct({ arg: Schema.NonEmptyString, axis: Vec3 }),
})
export type Along = typeof AlongSchema.Type

const CheckId = Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/))

/** °C: the case's temperature span, what a temperature check's error is a share of. */
const Span = Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0)))

const PointCheckSchema = Schema.Struct({
  id: CheckId,
  quantity: Schema.NonEmptyString,
  at: Vec3,
  along: Schema.optionalKey(AlongSchema),
  field: FieldSchema,
  reference: Schema.Union([ReferenceSchema, CalculixReferenceSchema, DocumentedReferenceSchema]),
  span: Span,
})

/**
 * The largest (or, for principalMin, the most negative) value of a stress over every node of some
 * faces, read with one `results.list` over `over`: a peak whose place on the face is not known in
 * advance, such as the hot spot of a fillet. `over` is a selector, as commands take it.
 */
const PeakFieldSchema = Schema.Literals(["principalMax", "principalMin", "vonMises"])
type PeakField = typeof PeakFieldSchema.Type

const PeakCheckSchema = Schema.Struct({
  id: CheckId,
  quantity: Schema.NonEmptyString,
  over: Schema.Unknown,
  field: PeakFieldSchema,
  reference: ReferenceSchema,
})

const MetricCheckSchema = Schema.Struct({
  id: CheckId,
  quantity: Schema.NonEmptyString,
  field: Schema.Struct({
    metric: MetricSchema,
    /** s: the instant a transient metric is read at (tmaxAt). */
    time: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  reference: ReferenceSchema,
  span: Span,
})

/**
 * A number of one connector's row in results.summary (assemblies specs 07 and 08): `name` is the
 * row's name ("Bolt-1", "Bolts, 2 of 4"); its tension or shear (N), bending moment (N·mm), a
 * bolt's stress (MPa) or its stretch (mm). `groupAxial` is the tension of one bolt of a group,
 * judged as a share of the group's load. A preloaded bolt's (spec 09): the tension it reached when
 * tightened, its first joint's clamp force after tightening and after the service load, the
 * statics identity's left side (its tension after loading less that clamp force), and the joint
 * constant against the textbook frustum estimate.
 */
const ConnectorValueSchema = Schema.Literals([
  "axial",
  "groupAxial",
  "shear",
  "bending",
  "stress",
  "stretch",
  "preloadReached",
  "clampTightened",
  "clampLoaded",
  "boltMinusClamp",
  "jointConstant",
])
type ConnectorValue = typeof ConnectorValueSchema.Type
const CONNECTOR_KIND: { readonly [V in ConnectorValue]: QuantityKind } = {
  axial: "connectorForce",
  groupAxial: "boltGroupForce",
  shear: "connectorForce",
  bending: "connectorMoment",
  stress: "boltStress",
  stretch: "connectorStretch",
  preloadReached: "jointForce",
  clampTightened: "jointForce",
  clampLoaded: "jointForce",
  boltMinusClamp: "jointForce",
  jointConstant: "jointConstant",
}

const ConnectorCheckSchema = Schema.Struct({
  id: CheckId,
  quantity: Schema.NonEmptyString,
  field: Schema.Struct({ connector: Schema.NonEmptyString, value: ConnectorValueSchema }),
  reference: ReferenceSchema,
})

const CheckSchema = Schema.Union([
  PointCheckSchema,
  PeakCheckSchema,
  MetricCheckSchema,
  ConnectorCheckSchema,
])

const isConnectorCheck = (c: typeof CheckSchema.Type): c is typeof ConnectorCheckSchema.Type =>
  typeof c.field === "object" && "connector" in c.field

const isPeakCheck = (c: typeof CheckSchema.Type): c is typeof PeakCheckSchema.Type => "over" in c

const MeshSize = Schema.String.check(Schema.isPattern(/^\d+(\.\d+)? mm$/))

/** Tier 3: an independent CalculiX deck on the same mesh, with ccx's own load keywords. */
const PlaneSchema = Schema.Struct({ axis: Schema.Literals(["x", "y", "z"]), value: Schema.Finite })
const SurfaceSchema = Schema.Union([
  Schema.Struct({ plane: PlaneSchema }),
  Schema.Struct({
    cylinder: Schema.Struct({ origin: Vec3, direction: Vec3, radius: Schema.Finite }),
  }),
  Schema.Struct({ sphere: Schema.Struct({ centre: Vec3, radius: Schema.Finite }) }),
])
export type Surface = typeof SurfaceSchema.Type

const Dof = Schema.Literals([1, 2, 3])
const CrossCheckSchema = Schema.Struct({
  material: Schema.Struct({ E: Schema.Finite, nu: Schema.Finite, density: Schema.Finite }),
  /** Single-dof constraints on every node of a plane (`*BOUNDARY`). */
  boundaries: Schema.Array(Schema.Struct({ plane: PlaneSchema, dofs: Schema.Array(Dof) })),
  /** `*DLOAD` pressure on element faces lying on a surface, or `GRAV` on every element. */
  loads: Schema.Array(
    Schema.Union([
      Schema.Struct({ pressure: Schema.Finite, on: SurfaceSchema }),
      Schema.Struct({ gravity: Schema.Finite, direction: Vec3 }),
    ]),
  ),
  /** Displacement components compared at the mesh node nearest each point. */
  points: Schema.NonEmptyArray(
    Schema.Struct({ quantity: Schema.NonEmptyString, at: Vec3, direction: Vec3 }),
  ),
})
export type CrossCheckSpec = typeof CrossCheckSchema.Type

const CommonFields = {
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  tier: Schema.Literals([1, 2, 3]),
  title: Schema.NonEmptyString,
  summary: Schema.NonEmptyString,
}

const RunnableFields = {
  /** Coarse to fine; the last size is the reference (converged) mesh. */
  meshSizes: Schema.NonEmptyArray(MeshSize),
  script: Schema.NonEmptyArray(Schema.Unknown),
  checks: Schema.NonEmptyArray(CheckSchema),
  crossCheck: Schema.optionalKey(CrossCheckSchema),
  /**
   * Where the error estimate must fall at every finer mesh: a point (`results.probe` error) or
   * "peak", the whole part's largest value (`peaks.error`).
   */
  errorProbe: Schema.optionalKey(
    Schema.Struct({
      quantity: Schema.NonEmptyString,
      at: Schema.Union([Vec3, Schema.Literal("peak")]),
    }),
  ),
}

const SupportedCaseSchema = Schema.Struct({
  ...CommonFields,
  status: Schema.Literal("supported"),
  ...RunnableFields,
})

/**
 * A case that runs but misses its reference for a reason that is understood. It is run and
 * reported with its numbers, and neither passes nor fails the suite while it fails the way it is
 * written down: `reason` says why, in words, and `grade` how far it misses (grade.ts). Every run
 * measures the grade again; a case whose grade moves, or that now passes, no longer matches.
 */
const KnownFailureCaseSchema = Schema.Struct({
  ...CommonFields,
  status: Schema.Literal("known-failure"),
  reason: Schema.NonEmptyString,
  grade: Schema.Literals(GRADES),
  ...RunnableFields,
})

/**
 * A case written down before the feature it needs exists: its quantities, their references with
 * citations, and the kind of each quantity, which fixes its tolerance as for any case. The report
 * lists it as pending with `reason` (the feature it waits on); it neither passes nor fails until
 * it becomes "supported" with a script.
 */
const PendingCaseSchema = Schema.Struct({
  ...CommonFields,
  status: Schema.Literal("pending"),
  /** What the case waits on, in words: "contact with friction (PRD H7)". */
  reason: Schema.NonEmptyString,
  checks: Schema.NonEmptyArray(
    Schema.Struct({
      id: CheckId,
      quantity: Schema.NonEmptyString,
      kind: Schema.Literals(QUANTITY_KINDS),
      reference: Schema.Union([ReferenceSchema, DocumentedReferenceSchema]),
    }),
  ),
})

const CaseFileSchema = Schema.Union([
  SupportedCaseSchema,
  KnownFailureCaseSchema,
  PendingCaseSchema,
])

interface CheckBase {
  readonly id: string
  readonly quantity: string
  readonly kind: QuantityKind
  readonly tolerance: number
  readonly reference: Reference
  /** °C: a temperature's error is a share of this span, never of the °C value. */
  readonly span?: number
}

/** A value probed on the part's fields. */
export interface PointCheck extends CheckBase {
  readonly at: Vec3
  /** Checked at every point of a path from `at`, or only at `at` (`results.probe`). */
  readonly along?: Along
  readonly field: Field
}

/** The peak of a stress over the nodes of some faces. */
export interface PeakCheck extends CheckBase {
  readonly over: unknown
  readonly field: PeakField
}

/** A whole-part number from results.summary. */
interface MetricCheck extends CheckBase {
  readonly field: { readonly metric: Metric; readonly time?: number }
}

/** A number of one connector's row in results.summary. */
interface ConnectorCheck extends CheckBase {
  readonly field: { readonly connector: string; readonly value: ConnectorValue }
}

export type Check = PointCheck | PeakCheck | MetricCheck | ConnectorCheck

interface CaseBase {
  readonly id: string
  readonly tier: Tier
  readonly title: string
  readonly summary: string
  readonly dir: string
}

export interface SupportedCase extends CaseBase {
  readonly status: "supported"
  /** Absolute path of the STEP file the script imports. */
  readonly geometry: string
  readonly meshSizes: readonly [string, ...string[]]
  /**
   * The script as written (sent to the session as is, like a client would) with each command's
   * decoded form, which proved it valid at load time.
   */
  readonly script: readonly { readonly json: unknown; readonly command: Command }[]
  readonly checks: readonly Check[]
  readonly crossCheck: CrossCheckSpec | null
  /** Probed at every mesh size, even in reference mode; the estimate must fall each time. */
  readonly errorProbe: { readonly quantity: string; readonly at: Vec3 | "peak" } | null
  /** Why the case misses its reference and by how much, when it is a known failure. */
  readonly knownFailure: { readonly reason: string; readonly grade: Grade } | null
}

/** A pending check: its reference and the tolerance it will be held to. */
interface PendingCheck {
  readonly id: string
  readonly quantity: string
  readonly tolerance: number
  readonly reference: Reference
}

interface PendingCase extends CaseBase {
  readonly status: "pending"
  readonly reason: string
  readonly checks: readonly PendingCheck[]
}

/** A case whose reference data is not available in this run (e.g. offline, --no-exemplars). */
interface SkippedCase extends CaseBase {
  readonly status: "skipped"
  readonly reason: string
}

export type BenchCase = SupportedCase | PendingCase | SkippedCase

/** Commands the runner sends itself; a case script that contains them is rejected. */
const RUNNER_COMMANDS = new Set<Command["cmd"]>([
  "mesh.set",
  "study.run",
  "results.summary",
  "results.probe",
  "results.list",
  "results.render",
  "study.sweep",
  "study.save",
  "study.open",
  "report.export",
  "history.undo",
  "history.redo",
])

const collect = <A>(results: readonly Result.Result<A, string>[]): Result.Result<A[], string> => {
  const out: A[] = []
  for (const r of results) {
    if (Result.isFailure(r)) return Result.fail(r.failure)
    out.push(r.success)
  }
  return Result.succeed(out)
}

const decodeScript = (
  script: readonly unknown[],
  dir: string,
): Result.Result<{ script: Command[]; geometry: string }, string> =>
  Result.flatMap(
    collect(
      script.map((raw, i) =>
        Result.mapError(
          decodeCommand(raw),
          (e) => `script[${i}] is not a valid command: ${e.message} ${e.fix}`,
        ),
      ),
    ),
    (commands) => {
      const first = commands[0]
      if (first?.cmd !== "geometry.import") {
        return Result.fail("the script must start with geometry.import")
      }
      const runnerOwned = commands.find((c) => RUNNER_COMMANDS.has(c.cmd))
      if (runnerOwned !== undefined) {
        return Result.fail(
          `the script must not contain ${runnerOwned.cmd}: the runner sets the mesh size, runs the study and reads the results`,
        )
      }
      const geometry = resolve(dir, first.path)
      return existsSync(geometry)
        ? Result.succeed({ script: commands, geometry })
        : Result.fail(
            `${first.path} does not exist; generate it with bun run --cwd benchmarks geometry`,
          )
    },
  )

/**
 * The material and gravity in the script and the formula arguments must agree, so a reference
 * cannot silently describe a different model from the one that was solved.
 */
const consistent = (
  script: readonly Command[],
  checks: readonly Check[],
): Result.Result<void, string> => {
  const scriptValues: Record<string, number> = {}
  for (const c of script) {
    if (c.cmd === "material.assign" && "custom" in c) {
      scriptValues["E"] = c.custom.E.value
      scriptValues["nu"] = c.custom.nu
      scriptValues["rho"] = c.custom.density.value
      if (c.custom.conductivity !== undefined) scriptValues["k"] = c.custom.conductivity.value
      if (c.custom.specificHeat !== undefined) scriptValues["c"] = c.custom.specificHeat.value
      if (c.custom.expansion !== undefined) scriptValues["alpha"] = c.custom.expansion.value
    }
    // A load whose value is an acceleration (gravity) gives the formulas their g.
    if (c.cmd === "load.add" && LOAD_STUDY[c.kind].magnitude === "acceleration")
      scriptValues["g"] = c.value.value
  }
  for (const check of checks) {
    for (const [key, expected] of Object.entries(scriptValues)) {
      const given = check.reference.args[key]
      if (given !== undefined && Math.abs(given - expected) > 1e-9 * Math.abs(expected)) {
        return Result.fail(
          `check ${check.id}: formula argument ${key} = ${given} but the script uses ${expected}`,
        )
      }
    }
  }
  return Result.succeed(undefined)
}

const calculixReference = (
  spec: CalculixReferenceSpec["calculix"],
  testDir: string,
): Result.Result<Reference, string> => {
  let files: { inp: string; datRef: string }
  try {
    files = {
      inp: readFileSync(join(testDir, `${spec.deck}.inp`), "utf8"),
      datRef: readFileSync(join(testDir, `${spec.deck}.dat.ref`), "utf8"),
    }
  } catch (error) {
    return Result.fail(`cannot read CalculiX test deck ${spec.deck}: ${String(error)}`)
  }
  return Result.map(referenceDisplacement(spec, files), ({ value, nodes }) => ({
    formula: `calculix:${spec.deck}`,
    text: `mean u${"xyz"[spec.component - 1]} over the ${nodes} printed nodes on ${spec.plane.axis} = ${spec.plane.value} in ${spec.deck}.dat.ref`,
    source: SOURCE_NOTE,
    args: {},
    value,
  }))
}

/** A value published in another code's validation manual, in Loadpath's units. */
const documentedReference = (
  d: (typeof DocumentedReferenceSchema.Type)["documented"],
): Reference => ({
  formula: "documented",
  text: d.text,
  source: d.source,
  args: { published: d.published, scale: d.scale },
  value: d.published * d.scale,
})

const decodeCase = (
  raw: unknown,
  dir: string,
  context: LoadContext,
): Result.Result<BenchCase, string> =>
  Result.flatMap(
    Result.mapError(
      Schema.decodeUnknownResult(CaseFileSchema)(raw, { onExcessProperty: "error" }),
      (e) => e.message,
    ),
    (file): Result.Result<BenchCase, string> => {
      if (basename(dir) !== file.id) {
        return Result.fail(`id "${file.id}" must match the folder name "${basename(dir)}"`)
      }
      const base = { id: file.id, tier: file.tier, title: file.title, summary: file.summary, dir }
      if (file.status === "pending") {
        return Result.map(
          collect(
            file.checks.map((c) =>
              Result.map(
                "documented" in c.reference
                  ? Result.succeed(documentedReference(c.reference.documented))
                  : evaluateReference(c.reference),
                (reference): PendingCheck => ({
                  id: c.id,
                  quantity: c.quantity,
                  tolerance: TOLERANCE[c.kind],
                  reference,
                }),
              ),
            ),
          ),
          (checks) => ({ ...base, status: "pending", reason: file.reason, checks }),
        )
      }
      const needsCalculix = file.checks.some((c) => "calculix" in c.reference)
      const testDir = context.calculixTests
      if (needsCalculix && testDir === null) {
        return Result.succeed({
          ...base,
          status: "skipped",
          reason: "its reference comes from the CalculiX test suite, which was not loaded",
        })
      }
      const checks = collect(
        file.checks.map((c) => {
          if (isConnectorCheck(c)) {
            const kind = CONNECTOR_KIND[c.field.value]
            const field = c.field
            return Result.map(evaluateReference(c.reference), (reference): Check => ({
              id: c.id,
              quantity: c.quantity,
              field,
              kind,
              tolerance: TOLERANCE[kind],
              reference,
            }))
          }
          if (isPeakCheck(c)) {
            const { id, quantity, over, field } = c
            return Result.flatMap(
              Result.mapError(
                decodeCommand({ cmd: "results.list", target: over, fields: [field] }),
                (e) => `check ${id}: "over" is not a selector: ${e.message} ${e.fix}`,
              ),
              () =>
                Result.map(evaluateReference(c.reference), (reference): Check => {
                  const kind = reference.chart === true ? "chartStress" : "stress"
                  return { id, quantity, over, field, kind, tolerance: TOLERANCE[kind], reference }
                }),
            )
          }
          if (!("at" in c)) {
            const kind = METRIC_KIND[c.field.metric]
            const field = c.field
            if (kind === "temperature" && c.span === undefined)
              return Result.fail(`check ${c.id}: a temperature check needs the case's "span" (°C)`)
            return Result.map(evaluateReference(c.reference), (reference): Check => ({
              id: c.id,
              quantity: c.quantity,
              field,
              kind,
              tolerance: TOLERANCE[kind],
              reference,
              ...(c.span === undefined ? {} : { span: c.span }),
            }))
          }
          const kind = kindOf(c.field)
          if (kind === "temperature" && c.span === undefined)
            return Result.fail(`check ${c.id}: a temperature check needs the case's "span" (°C)`)
          const ref = c.reference
          if ("documented" in ref) {
            return Result.succeed<Check>({
              ...c,
              kind,
              tolerance: TOLERANCE[kind],
              reference: documentedReference(ref.documented),
            })
          }
          return "calculix" in ref
            ? Result.map(calculixReference(ref.calculix, testDir ?? ""), (reference): Check => ({
                ...c,
                kind,
                tolerance: TOLERANCE.crossCheck,
                reference,
              }))
            : Result.flatMap(evaluateReference(ref), (reference): Result.Result<Check, string> => {
                if (reference.chart !== true)
                  return Result.succeed({ ...c, kind, tolerance: TOLERANCE[kind], reference })
                return kind === "stress"
                  ? Result.succeed({
                      ...c,
                      kind: "chartStress",
                      tolerance: TOLERANCE.chartStress,
                      reference,
                    })
                  : Result.fail(
                      `check ${c.id}: ${reference.formula} is read from a chart of stresses, so the check must read a stress`,
                    )
              })
        }),
      )
      return Result.flatMap(checks, (decoded) =>
        Result.flatMap(decodeScript(file.script, dir), ({ script, geometry }) =>
          Result.map(consistent(script, decoded), () => ({
            ...base,
            status: "supported" as const,
            geometry,
            meshSizes: file.meshSizes,
            script: script.map((command, i) => ({ json: file.script[i], command })),
            checks: decoded,
            crossCheck: file.crossCheck ?? null,
            errorProbe: file.errorProbe ?? null,
            knownFailure:
              file.status === "known-failure" ? { reason: file.reason, grade: file.grade } : null,
          })),
        ),
      )
    },
  )

export const loadCase = (
  dir: string,
  context: LoadContext = { calculixTests: null },
): Result.Result<BenchCase, string> => {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"))
  } catch (error) {
    return Result.fail(`cannot read ${join(dir, "case.json")}: ${String(error)}`)
  }
  return Result.mapError(decodeCase(raw, dir, context), (message) => `${dir}: ${message}`)
}

/** Every case under `cases/`, sorted by tier then id. Fails on the first invalid case file. */
export const loadCases = (
  context: LoadContext = { calculixTests: null },
  root: string = CASES_DIR,
): Result.Result<BenchCase[], string> =>
  Result.map(
    collect(
      readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "case.json")))
        .map((d) => loadCase(join(root, d.name), context)),
    ),
    (cases) => cases.toSorted((a, b) => a.tier - b.tier || a.id.localeCompare(b.id)),
  )
