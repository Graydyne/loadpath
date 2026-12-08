import { Schema, Struct } from "effect"
import { formatNumber, plural } from "./format"
import { BodyIdSchema, EdgeIdSchema, type FaceId, FaceIdSchema } from "./ids"

/*
 * What import found wrong with a STEP file, and what it changed to make a solid of it. Made by the
 * mesher's import helper (diagnostics.py), carried on the geometry index, shown before meshing and
 * readable by an agent. Lengths in mm, volumes in mm³.
 */

const FacePair = Schema.Tuple([FaceIdSchema, FaceIdSchema])

/** An edge with a face on one side only: the shell has a hole there. */
export const FreeEdgeIssueSchema = Schema.Struct({
  kind: Schema.Literal("free-edge"),
  edge: EdgeIdSchema,
  face: FaceIdSchema,
  length: Schema.Finite,
})

/** Two faces that share an edge but do not meet along it: `gap` is the widest distance seen. */
export const GapIssueSchema = Schema.Struct({
  kind: Schema.Literal("gap"),
  edge: EdgeIdSchema,
  faces: FacePair,
  gap: Schema.Finite,
})

/** A face far narrower than an element: `width` is twice its area over its perimeter. */
export const SliverIssueSchema = Schema.Struct({
  kind: Schema.Literal("sliver-face"),
  face: FaceIdSchema,
  width: Schema.Finite,
  area: Schema.Finite,
})

/** An edge far shorter than an element. */
export const TinyEdgeIssueSchema = Schema.Struct({
  kind: Schema.Literal("tiny-edge"),
  edge: EdgeIdSchema,
  faces: Schema.Array(FaceIdSchema),
  length: Schema.Finite,
})

/** Two faces that do not share an edge but pass through each other. */
export const SelfIntersectionIssueSchema = Schema.Struct({
  kind: Schema.Literal("self-intersection"),
  faces: FacePair,
})

/**
 * A face OpenCASCADE could not triangulate: it is drawn as a fan over its boundary, and the
 * check that the part's faces enclose its volume is approximate around it.
 */
export const UntriangulatedFaceIssueSchema = Schema.Struct({
  kind: Schema.Literal("untriangulated-face"),
  face: FaceIdSchema,
})

export const ImportIssueSchema = Schema.Union([
  FreeEdgeIssueSchema,
  GapIssueSchema,
  SliverIssueSchema,
  TinyEdgeIssueSchema,
  SelfIntersectionIssueSchema,
  UntriangulatedFaceIssueSchema,
]).annotate({ identifier: "ImportIssue" })
export type ImportIssue = typeof ImportIssueSchema.Type
export type ImportIssueKind = ImportIssue["kind"]

/** The file had surfaces but no solid; import sewed them into one within `tolerance`. */
export const ClosedShellRepairSchema = Schema.Struct({
  kind: Schema.Literal("closed-shell"),
  /** Faces sewn. */
  faces: Schema.Int,
  /** Edges that had a face on one side only before sewing. */
  freeEdges: Schema.Int,
  /** mm: the largest gap sewing closed. */
  tolerance: Schema.Finite,
  /** mm³ of the solid made. */
  volume: Schema.Finite,
})

/** An opt-in `geometry.heal` on the file: what it fixed. */
export const HealedRepairSchema = Schema.Struct({
  kind: Schema.Literal("healed"),
  /** mm: the largest gap or sliver width healing was allowed to close. */
  tolerance: Schema.Finite,
  /** Issues of each kind before and after. */
  before: Schema.Record(Schema.String, Schema.Int),
  after: Schema.Record(Schema.String, Schema.Int),
  /** mm³ of all bodies before and after. */
  volumeBefore: Schema.Finite,
  volumeAfter: Schema.Finite,
})

export type HealedRepair = typeof HealedRepairSchema.Type
export type ClosedShellRepair = typeof ClosedShellRepairSchema.Type

export const ImportRepairSchema = Schema.Union([
  ClosedShellRepairSchema,
  HealedRepairSchema,
]).annotate({ identifier: "ImportRepair" })
export type ImportRepair = typeof ImportRepairSchema.Type

/** Bodies that touched in the file and were joined into one solid (meshed with shared nodes). */
export const JoinedBodiesSchema = Schema.TupleWithRest(Schema.Tuple([BodyIdSchema, BodyIdSchema]), [
  BodyIdSchema,
])
export type JoinedBodies = typeof JoinedBodiesSchema.Type

export const ImportReportSchema = Schema.Struct({
  /**
   * Whether every body is a closed solid: each edge bounds exactly two of its faces, and its
   * faces, outward, enclose its volume.
   */
  closed: Schema.Boolean,
  /** What import changed to get a meshable solid. Empty for a clean solid. */
  repairs: Schema.Array(ImportRepairSchema),
  /** What is still wrong, worst first within each kind; at most MAX_ISSUES_PER_KIND per kind. */
  issues: Schema.Array(ImportIssueSchema),
  /** How many of each kind were found, including any not listed in `issues`. */
  counts: Schema.Record(Schema.String, Schema.Int),
  /** The thresholds the checks used, mm: scaled from the part's size. */
  limits: Schema.Struct({
    tinyEdge: Schema.Finite,
    sliverWidth: Schema.Finite,
    gap: Schema.Finite,
  }),
  /**
   * Bodies that touched and were joined into one solid, one group per solid: they share nodes
   * where they touch, so they act as bonded. Empty when no bodies touched.
   */
  joined: Schema.Array(JoinedBodiesSchema),
}).annotate({ identifier: "ImportReport" })
export type ImportReport = typeof ImportReportSchema.Type

export const MAX_ISSUES_PER_KIND = 20

const ISSUE_NOUNS: Readonly<
  Record<ImportIssueKind, { readonly one: string; readonly other: string }>
> = {
  "free-edge": { one: "free edge", other: "free edges" },
  gap: { one: "gap between faces", other: "gaps between faces" },
  "sliver-face": { one: "sliver face", other: "sliver faces" },
  "tiny-edge": { one: "tiny edge", other: "tiny edges" },
  "self-intersection": { one: "self-intersection", other: "self-intersections" },
  "untriangulated-face": {
    one: "face that could not be drawn",
    other: "faces that could not be drawn",
  },
}

const ISSUE_KINDS: readonly ImportIssueKind[] = Struct.keys(ISSUE_NOUNS)

const cm3 = (mm3: number): string => `${formatNumber(mm3 / 1000, 3)} cm³`

const facesOf = (issue: ImportIssue): readonly FaceId[] => {
  switch (issue.kind) {
    case "free-edge":
    case "sliver-face":
    case "untriangulated-face":
      return [issue.face]
    case "gap":
    case "self-intersection":
    case "tiny-edge":
      return issue.faces
  }
}

/**
 * The import report's words for what it found wrong on `face` ("sliver face", "self-intersection"),
 * worst first as the report lists them; empty when it found nothing there.
 */
export const issueNounsOn = (report: ImportReport, face: FaceId): readonly string[] => [
  ...new Set(
    report.issues.filter((i) => facesOf(i).includes(face)).map((i) => ISSUE_NOUNS[i.kind].one),
  ),
]

/**
 * Faces the import report flags with a defect that breaks meshing (crossings, slivers, gaps, tiny
 * edges), in the report's order: where a mesh that failed without saying where most likely did.
 */
export const meshBreakingFaces = (report: ImportReport): readonly FaceId[] => [
  ...new Set(
    report.issues
      .filter((i) => i.kind !== "free-edge" && i.kind !== "untriangulated-face")
      .flatMap(facesOf),
  ),
]

/** One sentence per repair, for people and agents alike. */
export const repairSentence = (r: ImportRepair): string => {
  switch (r.kind) {
    case "closed-shell":
      return `The file had surfaces but no solid. Loadpath closed them into a solid; check the volume: ${cm3(r.volume)}.`
    case "healed": {
      const changes = ISSUE_KINDS.filter((k) => (r.before[k] ?? 0) !== (r.after[k] ?? 0)).map(
        (k) => `${plural(r.before[k] ?? 0, ISSUE_NOUNS[k])} → ${formatNumber(r.after[k] ?? 0)}`,
      )
      return `Healed within ${formatNumber(r.tolerance)} mm: ${changes.length > 0 ? changes.join(", ") : "no issue changed"}. Volume ${cm3(r.volumeBefore)} → ${cm3(r.volumeAfter)}.`
    }
  }
}

/** One line per kind of issue, with the faces affected (at most `maxFaces` named). */
export const issueLines = (report: ImportReport, maxFaces = 8): string[] =>
  ISSUE_KINDS.flatMap((kind) => {
    const count = report.counts[kind] ?? 0
    if (count === 0) return []
    const faces = [...new Set(report.issues.filter((i) => i.kind === kind).flatMap(facesOf))]
    const named = faces.slice(0, maxFaces).join(" ")
    const more = faces.length > maxFaces || count > MAX_ISSUES_PER_KIND ? " …" : ""
    return [`${plural(count, ISSUE_NOUNS[kind])} (faces ${named}${more})`]
  })

/**
 * The bounding-box diagonals, mm, outside which a part's size is more likely a units mistake than
 * a real part. A judgement, not from a source: a watch gear is a few mm, and the largest benchmark
 * case is a 32 m beam (long-beam-self-weight), so the top is 100 m rather than 10 m. Outside them
 * import warns and goes on; it never refuses.
 */
export const PLAUSIBLE_PART_DIAGONAL = { min: 1, max: 100_000 } as const

interface UnitMistake {
  /** How many times too small or too large the part reads in mm. */
  readonly factor: number
  /** The units the file was probably written in. */
  readonly cause: string
}

/** Units a file may have been written in without saying so, as the factor it is off by in mm. */
const UNIT_MISTAKES: {
  readonly small: readonly [UnitMistake, ...UnitMistake[]]
  readonly large: readonly [UnitMistake, ...UnitMistake[]]
} = {
  small: [
    { factor: 1000, cause: "metres" },
    { factor: 25.4, cause: "inches" },
    { factor: 10, cause: "centimetres" },
  ],
  large: [{ factor: 1000, cause: "µm" }],
}
/** The size, mm, a corrected part is assumed to be nearest to (log scale) when guessing a cause. */
const TYPICAL_DIAGONAL = 100

const lengthText = (mm: number): string =>
  mm >= 1000 ? `${formatNumber(mm / 1000, 3)} m` : `${formatNumber(mm, 3)} mm`

/**
 * One sentence when a part's diagonal is outside PLAUSIBLE_PART_DIAGONAL: its size and the units
 * mistake that best explains it. Null for a plausible size.
 */
export const partSizeSentence = (diagonal: number): string | null => {
  const { min, max } = PLAUSIBLE_PART_DIAGONAL
  if (diagonal >= min && diagonal <= max) return null
  const small = diagonal < min
  const corrected = (factor: number) => (small ? diagonal * factor : diagonal / factor)
  const distance = (factor: number) => Math.abs(Math.log(corrected(factor) / TYPICAL_DIAGONAL))
  const [first, ...rest] = small ? UNIT_MISTAKES.small : UNIT_MISTAKES.large
  const likely = rest.reduce<UnitMistake>(
    (best, m) => (distance(m.factor) < distance(best.factor) ? m : best),
    first,
  )
  return `The part is ${lengthText(diagonal)} across its bounding box, likely ${formatNumber(likely.factor)}× too ${small ? "small" : "large"}: was it exported in ${likely.cause}? If so, export it again in mm.`
}

/** One sentence per group of bodies joined into one solid. */
const joinedSentence = (bodies: JoinedBodies): string =>
  `${formatNumber(bodies.length)} bodies touched and were joined into one solid; they act as bonded.`

/**
 * The import report as text: whether the part is closed, a size that suggests a units mistake
 * (from the part's bounding-box diagonal, mm), bodies joined, repairs, then issues.
 */
export const importReportLines = (report: ImportReport, diagonal: number): string[] => {
  const issues = issueLines(report)
  const size = partSizeSentence(diagonal)
  return [
    report.closed
      ? "The part is a closed solid."
      : "The part is not a closed solid: its faces leave a hole or do not enclose its volume, so the mesh or the volume may be wrong.",
    ...(size === null ? [] : [size]),
    ...report.joined.map(joinedSentence),
    ...report.repairs.map(repairSentence),
    ...(issues.length === 0
      ? []
      : [
          `Import found ${issues.join("; ")}. Meshing may fail near these faces; geometry.heal can close small gaps and slivers.`,
        ]),
  ]
}
