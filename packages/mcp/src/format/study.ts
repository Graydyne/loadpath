import type {
  Author,
  GeometryMatch,
  GeometryQueryResult,
  LoadpathError,
  Problem,
  RematchReport,
  StudySnapshot,
} from "@loadpath/contracts"
import { ERROR_RETRY } from "@loadpath/contracts"
import { axisName, direction, num, plural, point } from "./numbers.ts"
import { verdictLine } from "./results.ts"

/** Errors come back verbatim: what went wrong, then what to do. */
export const formatError = (error: LoadpathError, context?: string): string => {
  const problems = problemsOf(error)
  const head = context === undefined ? "" : `${context}\n`
  const retry = `Retry: ${ERROR_RETRY[error.code]}`
  if (problems.length > 0) {
    // The message and fix repeat the problems; list each once with its own fix.
    const errors = problems.filter((p) => p.severity === "error").length
    return [
      `${head}${error.code}: ${plural(errors, "error")} to fix before running:`,
      ...problems.map(problemLine),
      retry,
    ].join("\n")
  }
  return [`${head}${error.code}: ${error.message}`, `Fix: ${error.fix}`, retry].join("\n")
}

const problemsOf = (error: LoadpathError): readonly Problem[] => {
  const details = error.details
  if (typeof details !== "object" || details === null || !("problems" in details)) return []
  const problems = details.problems
  return Array.isArray(problems) ? (problems as Problem[]) : []
}

export const authorText = (a: Author): string => `${a.name} (${a.kind})`

const MAX_MATCHES = 30

const matchLine = (m: GeometryMatch, nameWidth: number): string => {
  const parts: string[] = []
  if (m.diameter !== undefined) parts.push(`diameter ${num(m.diameter)} mm`)
  if (m.axis !== undefined)
    parts.push(`axis ${axisName(m.axis.direction)} through ${point(m.axis.origin)}`)
  if (m.normal !== undefined) parts.push(`normal ${direction(m.normal)}`)
  parts.push(`area ${num(m.area)} mm²`)
  if (m.axis === undefined) parts.push(`centroid ${point(m.centroid)}`)
  if (m.distance !== undefined) parts.push(`${num(m.distance)} mm from the near point`)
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

const rematchName = (t: RematchReport["lost"][number]["target"]) =>
  "selection" in t ? `selection ${t.selection}` : t.item

export const formatRematch = (r: RematchReport | null): string | null => {
  if (r === null || r.matched.length + r.ambiguous.length + r.lost.length === 0) return null
  const lines = ["Re-matched to the new geometry:"]
  for (const m of r.matched) {
    lines.push(
      `  ${rematchName(m.target)}: ${m.from.join(" ")} -> ${m.to.join(" ")} (score ${num(m.score)})`,
    )
  }
  for (const a of r.ambiguous) {
    lines.push(
      `  ${rematchName(a.target)}: AMBIGUOUS, needs confirmation; candidates ${a.candidates.map((c) => c.faces.join(" ")).join(" | ")}`,
    )
  }
  for (const l of r.lost)
    lines.push(
      `  ${rematchName(l.target)}: LOST (was ${l.from.join(" ")}); retarget it with item.update`,
    )
  const lostItems = r.lost.flatMap((l) => ("item" in l.target ? [l.target.item] : []))
  if (r.matched.length + r.ambiguous.length === 0 && lostItems.length > 0) {
    lines.push(
      `Nothing matched, so this is probably a different part. If so, remove the old items in the same study_apply as the new setup: ${lostItems.map((id) => `{"cmd": "item.remove", "id": "${id}"}`).join(", ")}.`,
    )
  }
  return lines.join("\n")
}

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
  const size = g.bbox.max.map((hi, i) => num(hi - (g.bbox.min[i] ?? 0))).join(" x ")
  const volume = g.bodies.reduce((sum, b) => sum + b.volume, 0)
  const cyl = g.features.filter((f) => f.kind === "hole" || f.kind === "boss")
  const planar = g.features.filter((f) => f.kind !== "hole" && f.kind !== "boss")
  const lines = [
    `Geometry: ${g.path}, ${plural(g.bodies.length, "body", "bodies")}, ${plural(g.faces.length, "face")}, ${size} mm (box ${point(g.bbox.min)} to ${point(g.bbox.max)}), volume ${num(volume)} mm³.`,
  ]
  if (cyl.length > 0) {
    lines.push(
      `Holes and bosses: ${cyl
        .map((f) =>
          "diameter" in f
            ? `${f.name} (${f.kind} diameter ${num(f.diameter)} mm, axis ${axisName(f.axis.direction)} at ${point(f.axis.origin)})`
            : f.name,
        )
        .join("; ")}.`,
    )
  }
  const extreme = planar.filter((f) => f.name.startsWith("face."))
  const groups = planar.filter((f) => !f.name.startsWith("face."))
  if (extreme.length > 0) {
    lines.push(
      `Outermost planar faces: ${extreme.map((f) => `${f.name} (${num(f.area)} mm² at ${point(f.centroid)})`).join("; ")}.`,
    )
  }
  if (groups.length > 0) {
    lines.push(
      `All planar faces by normal: ${groups.map((f) => `${f.name} (${plural(f.faces.length, "face")})`).join(", ")}. Other faces: query them with geometry_query.`,
    )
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
      : `Material: ${m.name}${m.id === null ? " (custom)" : ` (${m.id})`}, E ${num(m.E / 1000)} GPa, yield ${m.yield === null ? "unknown" : `${num(m.yield)} MPa`}${m.printed ? ", 3D-printed" : ""} [${authorText(m.createdBy)}].`,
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
  const crit = snap.criteria
  const criteria = [
    crit.targetSafetyFactor === null ? null : `safety factor >= ${num(crit.targetSafetyFactor)}`,
    crit.maxDisplacement === null ? null : `displacement <= ${crit.maxDisplacement.text}`,
  ].filter((c) => c !== null)
  lines.push(
    `Criteria: ${criteria.length === 0 ? "none (set them with study.set to get PASS/FAIL)" : criteria.join(", ")}${lastAuthor(snap, "study.set")}.`,
  )
  lines.push(
    `Mesh: ${snap.mesh.size}${snap.mesh.lastGlobalSize === null ? "" : ` (last run ${num(snap.mesh.lastGlobalSize)} mm)`}.`,
  )
  lines.push(
    snap.geometry.status === "none"
      ? "Check: nothing is set up yet; start with geometry_import."
      : formatProblems(snap.problems),
  )
  if (snap.run.state === "busy") {
    lines.push(
      `Busy: ${snap.run.kind}${snap.run.stage === null ? "" : `, ${snap.run.stage}`} ${Math.round(snap.run.pct)}% (since ${snap.run.startedAt}).`,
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
    ...recent.map((h) => `  ${h.id} ${h.sentence}`),
  )
  return lines.join("\n")
}
