import {
  type FaceId,
  LIST_MAX_ROWS,
  type ListColumn,
  type ListField,
  type LoadpathError,
  type PlacedClip,
  type PlacedList,
  type ResultsListed,
  type Selector,
  type Vec3,
  formatCount,
  formatDataNumber,
  loadpathError,
  plural,
} from "@loadpath/contracts"
import { loadedGeometry, resolveSelector, targetFaces } from "@loadpath/study"
import { clipPlane, sectionCap, sectionCaption } from "@loadpath/viewport"
import { Result } from "effect"
import { locatePoint, sampleAt } from "./pipeline/fields.ts"
import { nodeAt } from "./pipeline/regions.ts"
import type { Solution } from "./pipeline/run.ts"
import {
  NO_PLASTIC_STRAIN,
  type RunResults,
  nearestNodeOf,
  noSolution,
  safetyFactorAt,
} from "./results.ts"
import { pointRead } from "./results/body-reads.ts"

/*
 * results.list: result values as a table, along a straight path through the part (interpolated in
 * the element each point falls in, as results.probe reads a point) or at every node of some faces.
 * Units are in the header; every row says whether its stress is trusted.
 */

const DEFAULT_FIELDS: readonly ListField[] = ["vonMises", "displacement"]
const DEFAULT_POINTS = 21

/** Each column's header in words and its unit; the CSV header reads "von Mises (MPa)". */
const FIELD_COLUMNS: { readonly [F in ListField]: { label: string; unit: string } } = {
  vonMises: { label: "von Mises", unit: "MPa" },
  principalMax: { label: "principal max", unit: "MPa" },
  principalMid: { label: "principal mid", unit: "MPa" },
  principalMin: { label: "principal min", unit: "MPa" },
  displacement: { label: "displacement", unit: "mm" },
  displacementX: { label: "displacement x", unit: "mm" },
  displacementY: { label: "displacement y", unit: "mm" },
  displacementZ: { label: "displacement z", unit: "mm" },
  safetyFactor: { label: "safety factor", unit: "" },
  plasticStrain: { label: "equivalent plastic strain", unit: "%" },
}

const column = (key: string, label: string, unit: string): ListColumn => ({ key, label, unit })
const POSITION = [column("x", "x", "mm"), column("y", "y", "mm"), column("z", "z", "mm")]
const TRUSTED = column("trusted", "trusted", "")

/** Every field's value at one place, from the nodal fields. */
interface Values {
  readonly vonMises: number
  readonly principal: readonly number[]
  readonly displacement: number
  readonly vector: readonly number[]
  readonly safetyFactor: number | null
  /** Equivalent plastic strain, %; null on a run without plasticity (refused before here). */
  readonly plasticStrain: number | null
}

const pick = (v: Values, field: ListField): number | null => {
  switch (field) {
    case "vonMises":
      return v.vonMises
    case "principalMax":
      return v.principal[0] ?? 0
    case "principalMid":
      return v.principal[1] ?? 0
    case "principalMin":
      return v.principal[2] ?? 0
    case "displacement":
      return v.displacement
    case "displacementX":
      return v.vector[0] ?? 0
    case "displacementY":
      return v.vector[1] ?? 0
    case "displacementZ":
      return v.vector[2] ?? 0
    case "safetyFactor":
      return v.safetyFactor
    case "plasticStrain":
      return v.plasticStrain
  }
}

type Cell = number | boolean | null

/** One row: where, the values (null outside the part) and whether its stress is real. */
interface Row {
  readonly lead: readonly number[]
  readonly values: Values | null
  readonly trusted: boolean | null
}

const header = (c: ListColumn) => (c.unit === "" ? c.label : `${c.label} (${c.unit})`)

const csvCell = (cell: Cell): string =>
  cell === null ? "" : typeof cell === "boolean" ? (cell ? "yes" : "no") : formatDataNumber(cell)

const table = (
  command: PlacedList,
  over: ResultsListed["over"],
  lead: readonly ListColumn[],
  rows: readonly Row[],
  fields: readonly ListField[],
  notes: readonly string[],
): ResultsListed => {
  const columns = [
    ...lead,
    ...fields.map((f) => column(f, FIELD_COLUMNS[f].label, FIELD_COLUMNS[f].unit)),
    TRUSTED,
  ]
  const cells = rows.map((r): Cell[] => [
    ...r.lead,
    ...fields.map((f) => (r.values === null ? null : pick(r.values, f))),
    r.trusted,
  ])
  const common = { over, columns, count: rows.length, notes }
  return command.format === "csv"
    ? {
        ...common,
        format: "csv",
        csv: [columns.map(header), ...cells.map((r) => r.map(csvCell))]
          .map((line) => line.join(","))
          .join("\n"),
      }
    : { ...common, format: "json", rows: cells }
}

const untrustedNote = (rows: readonly Row[]): string[] => {
  const n = rows.filter((r) => r.trusted === false).length
  return n === 0
    ? []
    : [
        `${plural(n, { one: "row lies", other: "rows lie" })} inside an excluded singular region: ${n === 1 ? "its" : "their"} stress is not a real value (trusted: no).`,
      ]
}

const valuesAtNode = (solution: Solution, n: number): Values => {
  const { result } = solution.solved
  return {
    vonMises: result.vonMises[n] ?? 0,
    principal: [0, 1, 2].map((k) => result.principal[3 * n + k] ?? 0),
    displacement: solution.displacementMagnitude[n] ?? 0,
    vector: [0, 1, 2].map((k) => result.displacement[3 * n + k] ?? 0),
    safetyFactor: solution.safetyFactor === null ? null : (solution.safetyFactor[n] ?? 0),
    plasticStrain: solution.plasticStrain === null ? null : (solution.plasticStrain[n] ?? 0) * 100,
  }
}

/** Points farther than this share of the mesh size from every element are outside the part. */
const OUTSIDE_SHARE = 0.25

const listPath = (
  results: RunResults,
  solution: Solution,
  command: PlacedList,
  path: NonNullable<PlacedList["path"]>,
  fields: readonly ListField[],
): ResultsListed => {
  const { mesh, result, globalSize } = solution.solved
  const n = path.points ?? DEFAULT_POINTS
  const span: Vec3 = [
    path.to[0] - path.from[0],
    path.to[1] - path.from[1],
    path.to[2] - path.from[2],
  ]
  const length = Math.hypot(...span)
  const rows: Row[] = []
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1)
    const at: Vec3 = [
      path.from[0] + s * span[0],
      path.from[1] + s * span[1],
      path.from[2] + s * span[2],
    ]
    const location = locatePoint(mesh, at)
    const lead = [s * length, ...at]
    if (location.kind === "nearest-node" && location.distance > OUTSIDE_SHARE * globalSize) {
      rows.push({ lead, values: null, trusted: null })
      continue
    }
    const sample = (field: Float64Array, width = 1) => sampleAt(mesh, location, field, width)
    // Read in the body the point is in: either side of a bond keeps its own stress and yield.
    const read = pointRead(results, solution, location, sample(result.vonMises)[0] ?? 0)
    rows.push({
      lead,
      values: {
        vonMises: read.vonMises,
        principal: sample(result.principal, 3),
        displacement: sample(solution.displacementMagnitude)[0] ?? 0,
        vector: sample(result.displacement, 3),
        safetyFactor: read.safetyFactor,
        plasticStrain:
          solution.plasticStrain === null ? null : (sample(solution.plasticStrain)[0] ?? 0) * 100,
      },
      trusted: solution.trusted[nearestNodeOf(mesh, location, at)] === 1,
    })
  }
  const outside = rows.filter((r) => r.values === null).length
  const notes = [
    ...(outside === 0
      ? []
      : [
          `${formatCount(outside)} of ${formatCount(n)} points ${outside === 1 ? "lies" : "lie"} outside the part: ${outside === 1 ? "its" : "their"} cells are empty.`,
        ]),
    ...untrustedNote(rows),
  ]
  return table(
    command,
    "path",
    [column("distance", "distance", "mm"), ...POSITION],
    rows,
    fields,
    notes,
  )
}

const listTarget = (
  results: RunResults,
  solution: Solution,
  command: PlacedList,
  selector: Selector,
  fields: readonly ListField[],
): Result.Result<ResultsListed, LoadpathError> => {
  const geometry = loadedGeometry(results.study)
  if (geometry === null)
    return Result.fail(
      loadpathError(
        "NoGeometry",
        "The solved study has no geometry.",
        "Import a part and run again.",
      ),
    )
  return Result.flatMap(
    resolveSelector(selector, { geometry, selections: results.study.selections }),
    (members): Result.Result<ResultsListed, LoadpathError> => {
      const faces: FaceId[] = [...targetFaces({ selector, members, status: "ok" })]
      const { mesh } = solution.solved
      const nodes = [...new Set(faces.flatMap((f) => mesh.faceNodeSets[f] ?? []))].toSorted(
        (a, b) => a - b,
      )
      if (nodes.length === 0)
        return Result.fail(
          loadpathError(
            "MeshFaceMissing",
            `The solved mesh has no nodes on ${faces.join(", ")}.`,
            "Run the study again after re-importing the geometry.",
          ),
        )
      if (nodes.length > LIST_MAX_ROWS)
        return Result.fail(
          loadpathError(
            "InvalidCommand",
            `Those faces have ${formatCount(nodes.length)} nodes, more than the ${formatCount(LIST_MAX_ROWS)} rows a list can hold.`,
            "List fewer faces, or a path across them.",
          ),
        )
      const rows = nodes.map((node): Row => ({
        lead: nodeAt(mesh, node),
        values: valuesAtNode(solution, node),
        trusted: solution.trusted[node] === 1,
      }))
      return Result.succeed(table(command, "target", POSITION, rows, fields, untrustedNote(rows)))
    },
  )
}

/**
 * The cut face of a section, one row per point where the plane crosses a volume edge (the cut
 * face's own vertices, so the rows are what the section picture is coloured from). Values on an
 * edge are interpolated between its two nodes; a row is trusted when both are.
 */
const listSection = (
  results: RunResults,
  solution: Solution,
  command: PlacedList,
  section: PlacedClip,
  fields: readonly ListField[],
): Result.Result<ResultsListed, LoadpathError> => {
  const volume = results.volume
  const skin = results.skin
  if (volume === null || skin === null) return Result.fail(noSolution(results.analysis.summary))
  const plane = clipPlane(section, skin.skin.positions)
  const cap = sectionCap(volume.mesh, plane)
  const { a, b, w } = cap.blend
  if (w.length === 0)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `${sectionCaption(plane)} misses the part: the plane does not cross it.`,
        "Place the section through the part: a point inside it, or a normal and an at within its extent.",
      ),
    )
  // Every k-th point when the cut face has more than a list can hold, said in a note.
  const every = Math.ceil(w.length / LIST_MAX_ROWS)
  const { result } = solution.solved
  const mix = (field: ArrayLike<number>, i: number, width = 1, k = 0): number => {
    const va = field[(a[i] ?? 0) * width + k] ?? 0
    return va + (w[i] ?? 0) * ((field[(b[i] ?? 0) * width + k] ?? 0) - va)
  }
  const rows: Row[] = []
  for (let i = 0; i < w.length; i += every) {
    const vonMises = mix(result.vonMises, i)
    rows.push({
      lead: [0, 1, 2].map((k) => cap.positions[i * 3 + k] ?? 0),
      values: {
        vonMises,
        principal: [0, 1, 2].map((k) => mix(result.principal, i, 3, k)),
        displacement: mix(solution.displacementMagnitude, i),
        vector: [0, 1, 2].map((k) => mix(result.displacement, i, 3, k)),
        safetyFactor: safetyFactorAt(results, vonMises),
        plasticStrain:
          solution.plasticStrain === null ? null : mix(solution.plasticStrain, i) * 100,
      },
      trusted: solution.trusted[a[i] ?? 0] === 1 && solution.trusted[b[i] ?? 0] === 1,
    })
  }
  const notes = [
    `${sectionCaption(plane)}: one row per point where the plane crosses an element edge.`,
    ...(every === 1
      ? []
      : [
          `The cut face has ${formatCount(w.length)} points, more than ${formatCount(LIST_MAX_ROWS)} rows: every ${formatCount(every)}th is listed.`,
        ]),
    ...untrustedNote(rows),
  ]
  return Result.succeed(table(command, "section", POSITION, rows, fields, notes))
}

/** The table results.list asks for, from a published run. */
export const listResults = (
  results: RunResults,
  command: PlacedList,
): Result.Result<ResultsListed, LoadpathError> => {
  const solution = results.analysis.solution
  if (solution === null) return Result.fail(noSolution(results.analysis.summary))
  const fields = command.fields ?? DEFAULT_FIELDS
  if (fields.includes("safetyFactor") && solution.safetyFactor === null)
    return Result.fail(
      loadpathError(
        "NoSafetyFactor",
        "The material has no yield strength, so there is no safety factor to list.",
        "Leave safetyFactor out of fields, or assign a material with a yield strength and run again.",
      ),
    )
  if (fields.includes("plasticStrain") && solution.plasticStrain === null)
    return Result.fail(NO_PLASTIC_STRAIN)
  if (command.path !== undefined)
    return Result.succeed(listPath(results, solution, command, command.path, fields))
  if (command.target !== undefined)
    return listTarget(results, solution, command, command.target, fields)
  if (command.section !== undefined)
    return listSection(results, solution, command, command.section, fields)
  // The schema takes exactly one of path, target and section.
  return Result.fail(
    loadpathError(
      "InvalidCommand",
      'A list is of one thing: a "target", a "path" or a "section".',
      "Give a path, a target or a section.",
    ),
  )
}
