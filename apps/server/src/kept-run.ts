import {
  BodyIdSchema,
  EdgeIdSchema,
  FaceIdSchema,
  type BucklingSummary,
  type FatigueSummary,
  type ModalSummary,
  type Motion,
  NO_MOTION,
  type StaticResults,
  type StaticSummary,
  type ResultSummary,
  type SummaryTable,
  SUPPORT_KINDS,
  Vec3Schema,
  matchSummary,
  scaledMotion,
  smallMotion,
} from "@loadpath/contracts"
import { oneBody } from "@loadpath/mesher-gmsh"
import type { KeptArray, KeptFields, ReadyStudy } from "@loadpath/session-core"
import { dutyOf, passingVerdict } from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { type Analysis, solutionOf } from "./pipeline/run.ts"

/*
 * A published run as data to keep beside the study (session-core kept-results.ts writes it), and
 * back. It holds the solved model a run's reads use (`SolvedModel`) and the fields worked out
 * from it, exactly, as float64; the skin and extremes are worked out again by `solutionOf`, the
 * same function the run used. Everything read back is checked here, at the boundary: a document
 * that does not decode, or an array that does not fit the mesh, is refused with a reason.
 */

const SpotCauseSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("sharpEdge"), edge: EdgeIdSchema }),
  Schema.Struct({
    kind: Schema.Literal("supportBoundary"),
    face: FaceIdSchema,
    // Runs kept before a cause named its support read as fixed: a kept run is read for its
    // excluded regions, which do not depend on the support's kind.
    support: Schema.Literals(SUPPORT_KINDS).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("fixed" as const)),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("loadBoundary"), face: FaceIdSchema }),
  Schema.Struct({ kind: Schema.Literal("bondBoundary"), face: FaceIdSchema }),
  Schema.Struct({ kind: Schema.Literal("contactBoundary"), face: FaceIdSchema }),
  Schema.Struct({
    kind: Schema.Literal("connectorBoundary"),
    face: FaceIdSchema,
    edge: Schema.String,
  }),
])

const Assessed = {
  spot: Schema.Struct({
    at: Vec3Schema,
    vonMises: Schema.Finite,
    localSize: Schema.Finite,
    faces: Schema.Array(FaceIdSchema),
    ball: Schema.optionalKey(Schema.Finite),
    size: Schema.optionalKey(Schema.Finite),
    cause: Schema.NullOr(SpotCauseSchema),
  }),
  before: Schema.Finite,
  after: Schema.Finite,
  growthPct: Schema.Finite,
  radius: Schema.Finite,
}

/** A singular spot always has its cause; a finite one may have none. */
const AssessmentSchema = Schema.Union([
  Schema.Struct({ ...Assessed, kind: Schema.Literal("singularity"), cause: SpotCauseSchema }),
  Schema.Struct({
    ...Assessed,
    kind: Schema.Literals(["unconverged", "converged"]),
    cause: Schema.NullOr(SpotCauseSchema),
  }),
])

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Size = Schema.Finite.check(Schema.isGreaterThan(0))

/** The verdict mesh's size field (run.ts MeshBasis), which a later mesh study multiplies. */
const BasisSchema = Schema.Struct({
  globalSize: Size,
  refinements: Schema.Array(
    Schema.Union([
      Schema.Struct({ by: Schema.Literal("faces"), faces: Schema.Array(FaceIdSchema), size: Size }),
      Schema.Struct({
        by: Schema.Literal("around"),
        around: Schema.Struct({ center: Vec3Schema, radius: Size }),
        size: Size,
      }),
    ]),
  ),
  curvatureFloor: Schema.Finite,
})

const DocumentSchema = Schema.Struct({
  /** Null for a run refused before any numbers existed (its summary says why). */
  solution: Schema.NullOr(
    Schema.Struct({
      globalSize: Schema.Finite,
      faceNodeSets: Schema.Record(FaceIdSchema, Schema.Array(Count)),
      faceElementFaces: Schema.Record(FaceIdSchema, Schema.Array(Schema.Tuple([Count, Count]))),
      assessments: Schema.Array(AssessmentSchema),
      /** Absent in runs kept before mesh studies: such a run is solved again for one. */
      basis: Schema.optionalKey(BasisSchema),
      /** The mesh's bodies, when more than one (their elements are the `elementBody` array). */
      bodies: Schema.optionalKey(Schema.NonEmptyArray(BodyIdSchema)),
      /** Each body's yield, MPa, when its own stress is kept (`bodyVonMises`, body after body). */
      bodyYields: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.Finite))),
    }),
  ),
})

/** The run's data to keep: its document and its arrays by name. */
export const keptFieldsOf = (analysis: Analysis): KeptFields => {
  const solution = analysis.solution
  if (solution === null) return { document: { solution: null }, arrays: {} }
  const { mesh, globalSize, result } = solution.solved
  const document: typeof DocumentSchema.Encoded = {
    solution: {
      globalSize,
      faceNodeSets: mesh.faceNodeSets,
      faceElementFaces: mesh.faceElementFaces,
      assessments: solution.assessments,
      ...(solution.basis === null ? {} : { basis: solution.basis }),
      ...(mesh.bodies.ids.length > 1 ? { bodies: mesh.bodies.ids } : {}),
      ...(solution.bodyStress === null ? {} : { bodyYields: solution.bodyStress.yields }),
    },
  }
  return {
    document,
    arrays: {
      nodes: mesh.nodes,
      elements: mesh.elements,
      ...(mesh.bodies.ids.length > 1 ? { elementBody: mesh.bodies.elementBody } : {}),
      surfaceTriangles: mesh.surfaceTriangles,
      displacement: result.displacement,
      vonMises: result.vonMises,
      principal: result.principal,
      trusted: solution.trusted,
      displacementMagnitude: solution.displacementMagnitude,
      vonMisesElement: solution.vonMisesElement,
      error: solution.error,
      ...(solution.safetyFactor === null ? {} : { safetyFactor: solution.safetyFactor }),
      ...(solution.plasticStrain === null ? {} : { plasticStrain: solution.plasticStrain }),
      ...(solution.bodyStress === null
        ? {}
        : { bodyVonMises: concatenated(solution.bodyStress.vonMises) }),
      ...(solution.fatigue === null ? {} : { fatigueDamage: solution.fatigue.damage }),
    },
  }
}

/** Per-body fields kept as one array, body after body; `split` reads them back. */
const concatenated = (fields: readonly Float64Array[]): Float64Array => {
  const out = new Float64Array(fields.reduce((n, f) => n + f.length, 0))
  let at = 0
  for (const f of fields) {
    out.set(f, at)
    at += f.length
  }
  return out
}
const split = (all: Float64Array, length: number): Float64Array[] =>
  Array.from({ length: all.length / length }, (_, i) => all.slice(i * length, (i + 1) * length))

const misfit = (what: string): Result.Result<never, string> =>
  Result.fail(`the kept ${what} does not fit its mesh`)

/** One kept array of the expected type and length. */
const arrayOf = <A extends KeptArray>(
  arrays: KeptFields["arrays"],
  name: string,
  type: new (length: number) => A,
  length: (n: number) => boolean,
): Result.Result<A, string> => {
  const array = arrays[name]
  return array instanceof type && length(array.length) ? Result.succeed(array) : misfit(name)
}

/** The summaries whose every number is in the summary itself: no solution is kept beside them. */
const FIELDLESS: SummaryTable<ModalSummary | BucklingSummary | null> = {
  static: () => null,
  modal: (s) => s,
  buckling: (s) => s,
  thermal: () => null,
  thermalStress: () => null,
  transientThermal: () => null,
  fatigue: () => null,
}

/** The summaries kept with a solution beside them: a static solve's, or one built on it. */
const WITH_SOLUTION: SummaryTable<StaticSummary | FatigueSummary | null> = {
  static: (s) => s,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: () => null,
  transientThermal: () => null,
  fatigue: (s) => s,
}

/** The motion of a run kept before its verdict said it, from its own numbers and the part's size. */
const motionOfOlder = (ready: ReadyStudy): SummaryTable<Motion | null> => {
  const small = (r: StaticResults) =>
    r.peaks.displacement.value === null
      ? null
      : smallMotion(r.peaks.displacement.value, ready.geometry.diagonal)
  return {
    static: (s) => (s.nonlinear?.largeDeformation === true ? { kind: "large" } : small(s)),
    modal: () => NO_MOTION,
    // Only the reference load's stress was kept, not how far it moved the part.
    buckling: () => null,
    thermal: () => NO_MOTION,
    thermalStress: (s) => small(s.static),
    transientThermal: () => NO_MOTION,
    fatigue: (s) => {
      const motion = small(s.static)
      const settings = ready.study.analysis
      return motion === null || !("blocks" in settings)
        ? null
        : scaledMotion(motion, Math.max(...dutyOf(settings).blocks.map((b) => b.scale)))
    },
  }
}

const UNKNOWN_MOTION =
  "No verdict: this run was made before Loadpath checked how far the part moves. Run it again."

/**
 * A kept summary with its motion. A run kept before motion was judged may say a part holds that
 * moves too far to judge: its pass is judged again here, where the run is read.
 */
const withMotion = (summary: ResultSummary, ready: ReadyStudy): ResultSummary => {
  const { verdict } = summary
  if (verdict.motion !== null || verdict.outcome === "refused") return summary
  const motion = matchSummary(summary, motionOfOlder(ready))
  if (verdict.outcome !== "holds" && verdict.outcome !== "yieldsLocally")
    return { ...summary, verdict: { ...verdict, motion } }
  return {
    ...summary,
    verdict: {
      ...verdict,
      ...(motion === null
        ? { outcome: "unchecked", headline: UNKNOWN_MOTION, pass: null, motion }
        : passingVerdict(verdict.outcome, verdict.headline, motion)),
    },
  }
}

/** The analysis a kept run describes, for `ready`'s study; a reason when it cannot be one. */
export const analysisFrom = (
  ready: ReadyStudy,
  keptSummary: ResultSummary,
  fields: KeptFields,
): Result.Result<Analysis, string> => {
  const resultSummary = withMotion(keptSummary, ready)
  const fieldless = matchSummary(resultSummary, FIELDLESS)
  if (fieldless !== null) return Result.succeed({ ready, summary: fieldless, solution: null })
  const summary = matchSummary(resultSummary, WITH_SOLUTION)
  if (summary === null) return Result.fail("the kept run has no fields this build keeps")
  const decoded = Schema.decodeUnknownResult(DocumentSchema)(fields.document)
  if (Result.isFailure(decoded)) return Result.fail("the kept run's document does not decode")
  const kept = decoded.success.solution
  if (kept === null) return Result.succeed({ ready, summary, solution: null })
  const { arrays } = fields
  const solution = Result.gen(function* () {
    const nodes = yield* arrayOf(arrays, "nodes", Float64Array, (l) => l % 3 === 0)
    const perNode = (k: number) => (l: number) => l === (k * nodes.length) / 3
    const elements = yield* arrayOf(arrays, "elements", Uint32Array, (l) => l % 10 === 0)
    const surfaceTriangles = yield* arrayOf(
      arrays,
      "surfaceTriangles",
      Uint32Array,
      (l) => l % 6 === 0,
    )
    const displacement = yield* arrayOf(arrays, "displacement", Float64Array, perNode(3))
    const vonMises = yield* arrayOf(arrays, "vonMises", Float64Array, perNode(1))
    const principal = yield* arrayOf(arrays, "principal", Float64Array, perNode(3))
    const trusted = yield* arrayOf(arrays, "trusted", Uint8Array, perNode(1))
    const magnitude = yield* arrayOf(arrays, "displacementMagnitude", Float64Array, perNode(1))
    const vonMisesElement = yield* arrayOf(arrays, "vonMisesElement", Float64Array, perNode(1))
    const error = yield* arrayOf(arrays, "error", Float64Array, perNode(1))
    const bodies =
      kept.bodies === undefined
        ? oneBody(ready.bodies[0].body.id, elements.length / 10)
        : {
            ids: kept.bodies,
            elementBody: yield* arrayOf(
              arrays,
              "elementBody",
              Uint16Array,
              (l) => l === elements.length / 10,
            ),
            // Faces between bodies are for meshing and solving; a kept run needs neither.
            interfaceSides: {},
          }
    const nodeCount = nodes.length / 3
    const bodyYields = kept.bodyYields
    const bodyStress =
      bodyYields === undefined
        ? null
        : {
            yields: bodyYields,
            vonMises: split(
              yield* arrayOf(
                arrays,
                "bodyVonMises",
                Float64Array,
                (l) => l === bodyYields.length * nodeCount,
              ),
              nodeCount,
            ),
          }
    const safetyFactor =
      arrays["safetyFactor"] === undefined
        ? null
        : yield* arrayOf(arrays, "safetyFactor", Float64Array, perNode(1))
    const plasticStrain =
      arrays["plasticStrain"] === undefined
        ? null
        : yield* arrayOf(arrays, "plasticStrain", Float64Array, perNode(1))
    const fatigue =
      arrays["fatigueDamage"] === undefined
        ? null
        : { damage: yield* arrayOf(arrays, "fatigueDamage", Float64Array, perNode(1)) }
    return solutionOf({
      solved: {
        mesh: {
          nodes,
          elements,
          surfaceTriangles,
          faceNodeSets: kept.faceNodeSets,
          faceElementFaces: kept.faceElementFaces,
          bodies,
        },
        globalSize: kept.globalSize,
        result: { displacement, vonMises, principal },
      },
      basis: kept.basis ?? null,
      assessments: kept.assessments,
      trusted,
      displacementMagnitude: magnitude,
      safetyFactor,
      bodyStress,
      vonMisesElement,
      error,
      plasticStrain,
      fatigue,
    })
  })
  return Result.map(solution, (s) => ({ ready, summary, solution: s }))
}
