import type {
  Author,
  GeometryMatch,
  GeometryQueryResult,
  Imported,
  IntentLine,
  LoadpathError,
  Problem,
  RematchReport,
  StudyChecked,
  StudySnapshot,
} from "@loadpath/contracts"
import {
  commandText,
  convert,
  errorReply,
  formatNumber,
  formatTime,
  formatVector,
  importReportLines,
  largerFaceSameWay,
  matchAnalysis,
  percentOf,
  ProblemsSchema,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { CRITERIA_TEXT, analysisTitle } from "./analysis-text.ts"
import { axisName, direction, plural } from "./numbers.ts"
import { formatDesign } from "./candidates.ts"
import { formatProposal } from "./proposal.ts"
import { standardsLines } from "./standards.ts"
import { verdictLine } from "./results.ts"

/** Errors come back verbatim: what went wrong, then what to do: the wire reply, in lines. */
export const formatError = (error: LoadpathError, context?: string): string => {
  const reply = errorReply(error)
  const problems = problemsOf(reply.details)
  const head = context === undefined ? "" : `${context}\n`
  const retry = `Retry: ${reply.retry}`
  if (problems.length > 0) {
    // The message and fix repeat the problems; list each once with its own fix.
    const errors = problems.filter((p) => p.severity === "error").length
    return [
      `${head}${reply.code}: ${plural(errors, "error")} to fix before running:`,
      ...problems.map(problemLine),
      retry,
    ].join("\n")
  }
  return [`${head}${reply.code}: ${reply.message}`, `Fix: ${reply.fix}`, retry].join("\n")
}

/** Details that list problems: anything else reads as the plain message and fix. */
const isProblemDetails = Schema.is(Schema.Struct({ problems: ProblemsSchema }))

const problemsOf = (details: unknown): readonly Problem[] =>
  isProblemDetails(details) ? details.problems : []

export const authorText = (a: Author): string => `${a.name} (${a.kind})`

const MAX_MATCHES = 30

const matchLine = (m: GeometryMatch, nameWidth: number): string => {
  const parts: string[] = m.words === undefined ? [] : [m.words]
  if (m.diameter !== undefined) parts.push(`diameter ${formatNumber(m.diameter)} mm`)
  if (m.axis !== undefined)
    parts.push(`axis ${axisName(m.axis.direction)} through ${formatVector(m.axis.origin)}`)
  if (m.normal !== undefined) parts.push(`normal ${direction(m.normal)}`)
  parts.push(`area ${formatNumber(m.area)} mm²`)
  if (m.axis === undefined) parts.push(`centroid ${formatVector(m.centroid)}`)
  if (m.distance !== undefined) parts.push(`${formatNumber(m.distance)} mm from the near point`)
  return `  ${m.name.padEnd(nameWidth)}  ${m.kind.padEnd(6)}  ${parts.join(", ")}  [${m.faces.join(" ")}]`
}

export const formatQuery = (result: GeometryQueryResult, listingAll: boolean): string => {
  const shown = result.matches.slice(0, MAX_MATCHES)
  const width = Math.max(4, ...shown.map((m) => m.name.length))
  const lines = [
    result.matches.length === 0
      ? 'No geometry matches. Widen the query (drop a filter, use a tolerance like "8 mm ± 1 mm") or call geometry_query with no arguments to list everything.'
      : `${plural(result.matches.length, "match", "matches")}; each name (first column) works as a target:`,
    ...shown.map((m) => matchLine(m, width)),
  ]
  if (result.matches.length > shown.length) {
    lines.push(
      `Showing ${shown.length} of ${result.matches.length}. Narrow with kind, normal, near + count, largest or diameter.`,
    )
  }
  if (result.namedSets.length > 0) {
    lines.push(
      `Named sets: ${result.namedSets.map((s) => `${s.name} (${plural(s.members, "member")}; "${s.name}[*]" for all)`).join(", ")}.`,
    )
  } else if (listingAll) {
    lines.push(
      'No named sets yet: name the faces you will reuse with selection.name (e.g. "holes.mount").',
    )
  }
  return lines.join("\n")
}

export const problemLine = (p: Problem): string =>
  `  ${p.severity} ${p.code}: ${p.message} Fix: ${p.fix}`

export const formatProblems = (problems: readonly Problem[]): string => {
  const errors = problems.filter((p) => p.severity === "error").length
  const warnings = problems.length - errors
  if (problems.length === 0) return "Check: no problems. Ready to run."
  return [
    `Check: ${plural(errors, "error")}, ${plural(warnings, "warning")}.${errors > 0 ? " The run is refused until the errors are fixed." : " It will run; read the warnings first."}`,
    ...problems.map(problemLine),
  ].join("\n")
}

/** "Held fixed at the left hole in the base. [support-1, set by h-4 support.add, Claude]" */
const intentLine = (l: IntentLine): string => {
  const source = [
    ...(l.item === undefined ? [] : [l.item]),
    ...(l.setBy === null ? [] : [`set by ${l.setBy.entry} ${l.setBy.cmd}, ${l.setBy.author.name}`]),
  ]
  return `  ${l.sentence}${source.length === 0 ? "" : ` [${source.join(", ")}]`}`
}

/**
 * study.check: the problems, then the setup in words, so an agent reads what the study models
 * next to what was asked and passes the request's facts as `expect` to have them compared.
 */
export const formatChecked = (checked: StudyChecked): string =>
  [
    formatProblems(checked.problems),
    "The setup models (compare with the request):",
    ...checked.intent.map(intentLine),
  ].join("\n")

const rematchName = (t: RematchReport["lost"][number]["target"]) =>
  "selection" in t ? `selection ${t.selection}` : t.item

/** What the study says a re-matched target is on now: an item's sentence, a set's members. */
export type RematchSubjects = Pick<StudySnapshot, "items" | "selections">

/** "Fixed support on the left hole in the base", or null when the study does not have it. */
const nowOn = (t: RematchReport["lost"][number]["target"], now: RematchSubjects): string | null => {
  if ("selection" in t) {
    const set = now.selections.find((s) => s.name === t.selection)
    return set === undefined ? null : set.members.map((m) => m.label).join(", ")
  }
  return now.items.find((i) => i.id === t.item)?.sentence ?? null
}

/**
 * The re-match after a geometry change, in words: what each item is on now and whether it kept
 * its faces (an exact match) or moved to the closest ones. Face ids appear only where the fix
 * needs them (selection.confirm).
 */
export const formatRematch = (r: RematchReport | null, now: RematchSubjects): string | null => {
  if (r === null || r.matched.length + r.ambiguous.length + r.lost.length === 0) return null
  const lines = ["Re-matched to the new geometry:"]
  for (const m of r.matched) {
    const on = nowOn(m.target, now)
    const how =
      m.score >= 1
        ? "kept its faces"
        : `moved to the closest faces (${formatNumber(Math.round(m.score * 100))}% alike); check it`
    lines.push(
      `  ${rematchName(m.target)} ${how}${on === null ? "" : `: ${on}`}${m.note === undefined ? "" : ` (${m.note})`}`,
    )
  }
  for (const a of r.ambiguous) {
    const confirm = `; accept the best with ${commandText({ cmd: "selection.confirm", target: a.target, faces: "best" })}`
    lines.push(
      `  ${rematchName(a.target)}: NEEDS CONFIRMATION (was on ${a.was}); candidates ${a.candidates.map((c) => c.faces.join(" ")).join(" | ")}${confirm}. study.run refuses until it is confirmed`,
    )
  }
  for (const l of r.lost)
    lines.push(
      `  ${rematchName(l.target)}: LOST (was on ${l.was}, faces ${l.from.join(" ")}); put it on its new faces with selection.confirm, or remove it`,
    )
  const lostItems = r.lost.flatMap((l) => ("item" in l.target ? [l.target.item] : []))
  if (r.matched.length + r.ambiguous.length === 0 && lostItems.length > 0) {
    lines.push(
      `Nothing matched, so this is probably a different part. If so, remove the old items in the same study_apply as the new setup: ${lostItems.map((id) => commandText({ cmd: "item.remove", id })).join(", ")}.`,
    )
  }
  return lines.join("\n")
}

/**
 * The reply to geometry.import (and geometry.heal): counts, the geometry paragraph with the
 * faces' names, and what re-matched. The MCP tool and `loadpath run` both print it.
 */
export const formatImported = (imported: Imported, snap: StudySnapshot): string =>
  [
    `Imported ${plural(imported.faces, "face")}, ${plural(imported.features, "derived feature")}.`,
    geometryText(snap),
    formatRematch(imported.rematch, snap),
  ]
    .filter((line) => line !== null)
    .join("\n")

const lastAuthor = (snap: StudySnapshot, cmd: string): string => {
  const entry = snap.history.findLast((h) => h.cmd.cmd === cmd)
  return entry === undefined ? "" : ` [${authorText(entry.author)}]`
}

/** Geometry, in one paragraph: what an agent needs to start picking faces. */
export const geometryText = (snap: StudySnapshot): string => {
  const g = snap.geometry
  if (g.status === "none") return "Geometry: none. Import a STEP file with geometry_import."
  if (g.status === "detached")
    return `Geometry: ${g.path} is not loaded (file missing?). Import it again.`
  const size = g.bbox.max.map((hi, i) => formatNumber(hi - (g.bbox.min[i] ?? 0))).join(" x ")
  const volume = g.bodies.reduce((sum, b) => sum + b.volume, 0)
  const cyl = g.features.filter((f) => f.kind === "hole" || f.kind === "boss")
  const planar = g.features.filter((f) => f.kind !== "hole" && f.kind !== "boss")
  // The unit the file declares (spec 51 G2), so a size off by a unit slip reads as one.
  const declared =
    g.declaredUnit === undefined
      ? ""
      : g.declaredUnit === null
        ? ", the file names no length unit"
        : g.declaredUnit === "other"
          ? ", the file in a length unit Loadpath does not read"
          : `, the file in ${g.declaredUnit}${g.readAs === undefined ? "" : ` read as ${g.readAs}`}`
  const lines = [
    `Geometry: ${g.path}, ${plural(g.bodies.length, "body", "bodies")}, ${plural(g.faces.length, "face")}, ${size} mm${declared} (box ${formatVector(g.bbox.min)} to ${formatVector(g.bbox.max)}), volume ${formatNumber(volume)} mm³.`,
  ]
  if (cyl.length > 0) {
    lines.push(
      `Holes and bosses: ${cyl
        .map((f) =>
          "diameter" in f
            ? `${f.name} (${f.kind} diameter ${formatNumber(f.diameter)} mm, axis ${axisName(f.axis.direction)} at ${formatVector(f.axis.origin)})`
            : f.name,
        )
        .join("; ")}.`,
    )
  }
  const extreme = planar.filter((f) => f.name.startsWith("face."))
  const groups = planar.filter((f) => !f.name.startsWith("face."))
  // face.top is the outermost face, not the main one: say so where they differ.
  const larger = (f: (typeof extreme)[number]): string => {
    const face = largerFaceSameWay(g, f.faces)
    return face === null
      ? ""
      : `; larger one the same way: ${formatNumber(face.area)} mm² at ${formatVector(face.centroid)}`
  }
  if (extreme.length > 0) {
    lines.push(
      `Outermost planar faces: ${extreme.map((f) => `${f.name} (${formatNumber(f.area)} mm² at ${formatVector(f.centroid)}${larger(f)})`).join("; ")}.`,
    )
  }
  if (groups.length > 0) {
    lines.push(
      `All planar faces by normal: ${groups.map((f) => `${f.name} (${plural(f.faces.length, "face")})`).join(", ")}. Other faces: query them with geometry_query.`,
    )
  }
  if (g.importReport !== undefined) {
    const diagonal = Math.hypot(...g.bbox.max.map((hi, i) => hi - (g.bbox.min[i] ?? 0)))
    for (const x of importReportLines(g.importReport, diagonal, g.readAs ?? g.declaredUnit))
      lines.push(x)
  }
  return lines.join("\n")
}

/** The study tree as text: names, values, and who set up each item. */
export const formatSnapshot = (snap: StudySnapshot): string => {
  const lines: string[] = [
    `Study ${snap.name === null ? "(unnamed)" : `"${snap.name}"`}${snap.file === null ? ", not saved" : `, file ${snap.file}`}.`,
  ]
  lines.push(geometryText(snap))
  lines.push(
    snap.selections.length === 0
      ? "Named sets: none."
      : `Named sets: ${snap.selections.map((s) => `${s.name} = ${s.members.map((m) => m.label).join(", ")}${s.status === "ok" ? "" : ` (${s.status})`} [${authorText(s.createdBy)}]`).join("; ")}.`,
  )
  const m = snap.material
  lines.push(
    m === null
      ? "Material: none."
      : `Material: ${m.name}${m.id === null ? " (custom)" : ` (${m.id})`}, E ${formatNumber(convert("pressure", m.E, "MPa", "GPa"))} GPa, yield ${m.yield === null ? "unknown" : `${formatNumber(m.yield)} MPa`}${m.printed ? ", 3D-printed" : ""} [${authorText(m.createdBy)}].`,
  )
  for (const kind of ["support", "load", "refine"] as const) {
    const items = snap.items.filter((i) => i.kind === kind)
    const title = kind === "support" ? "Supports" : kind === "load" ? "Loads" : "Mesh refinements"
    if (items.length === 0) {
      if (kind !== "refine") lines.push(`${title}: none.`)
      continue
    }
    lines.push(`${title}:`)
    for (const i of items) {
      const flags = [
        i.suppressed ? "SUPPRESSED" : null,
        i.status !== null && i.status !== "ok" ? `target ${i.status}` : null,
      ]
        .filter((f) => f !== null)
        .join(", ")
      lines.push(
        `  ${i.id}  ${i.sentence}${flags === "" ? "" : `  (${flags})`}  [${authorText(i.createdBy)}]`,
      )
    }
  }
  const criteria = matchAnalysis(snap.analysis, CRITERIA_TEXT)
  lines.push(
    `${analysisTitle(snap.analysis.type)} study. Criteria: ${criteria.length === 0 ? "none (set them with study.set to get PASS/FAIL)" : criteria.join(", ")}${lastAuthor(snap, "study.set")}.`,
  )
  for (const line of standardsLines(snap.standards)) lines.push(line)
  if (snap.design !== undefined) lines.push(formatDesign(snap.design))
  lines.push(
    `Mesh: ${snap.mesh.size}${snap.mesh.lastGlobalSize === null ? "" : ` (last run ${formatNumber(snap.mesh.lastGlobalSize)} mm)`}.`,
  )
  lines.push(
    snap.geometry.status === "none"
      ? "Check: nothing is set up yet; start with geometry_import."
      : formatProblems(snap.problems),
  )
  if (snap.run.state === "busy") {
    lines.push(
      `Busy: ${snap.run.kind}${snap.run.progress === null ? "" : `, ${snap.run.progress.stage} ${percentOf(snap.run.progress)}%`} (since ${formatTime(snap.run.startedAt)}).`,
    )
  }
  if (snap.results === null) {
    lines.push("Results: none yet.")
  } else {
    lines.push(
      `Results: ${verdictLine(snap.results.summary)}${snap.results.stale ? " STALE: the study changed since; run again." : ""}`,
    )
  }
  const recent = snap.history.slice(-5)
  lines.push(
    `History: ${plural(snap.history.length, "change")}${snap.history.length > recent.length ? `, last ${recent.length}` : ""}${recent.length > 0 ? ":" : "."}`,
  )
  for (const h of recent) lines.push(`  ${h.id} ${h.sentence}`)
  if (snap.proposal !== null) lines.push(formatProposal(snap.proposal))
  return lines.join("\n")
}
