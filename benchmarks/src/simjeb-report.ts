import { SIMJEB_END, SIMJEB_START } from "./report.ts"
import type { LoadCaseResult, ReferencePeaks } from "./simjeb.ts"
import type { PublishedCase, PublishedRun } from "./simjeb-results.ts"
import { SIMJEB } from "./simjeb-data.ts"

/*
 * The SimJEB section of REPORT.md: one row per bracket and load case, then the agreement
 * distribution. Written by `bun run bench:simjeb --accept-simjeb-licence --publish` between marker comments, which
 * `bun run bench` keeps when it rewrites the rest of the report.
 */

export const TOLERANCE = {
  /** CalculiX C3D4 on OptiStruct's mesh against OptiStruct: the boundary conditions match. */
  bcCheck: 0.005,
  /** Loadpath's peak displacement against the C3D10 reference. */
  displacement: 0.02,
  /** Von Mises against the C3D10 reference at matched points: median, and at its hotspot. */
  stressMedian: 0.05,
  hotspot: 0.1,
  /** Loadpath against itself on a finer mesh, when no C3D10 reference fits this machine. */
  selfDisplacement: 0.02,
  selfVonMises: 0.05,
} as const

const pct = (x: number | null | undefined) =>
  x === null || x === undefined || !Number.isFinite(x)
    ? "–"
    : `${x >= 0 ? "+" : "−"}${Math.abs(100 * x).toFixed(1)} %`
const num = (x: number | null | undefined, digits = 4) =>
  x === null || x === undefined ? "–" : String(Number(x.toPrecision(digits)))
const cell = (s: string) => s.replace(/\|/g, "\\|")
const row = (cells: readonly string[]) => `| ${cells.map(cell).join(" | ")} |`

/** Which stage stopped a run: the failing command, read from the failure message. */
export const stage = (failure: string): string => {
  const cmd = /^(?:not run, [a-z]+ did not mesh: )?([a-z]+\.[a-z]+):/.exec(failure)?.[1]
  if (cmd === "geometry.import") return "import"
  if (cmd === "study.run") return /mesh/i.test(failure) ? "mesh" : "solve"
  if (cmd === undefined) return failure.startsWith("fetch") ? "download" : "set-up"
  return cmd
}

const relative = (value: number | null, reference: number | null): number | null =>
  value === null || reference === null ? null : (value - reference) / reference

/** CalculiX C3D4 against OptiStruct on the same mesh: how exactly the supports and loads match. */
export const bcError = (p: ReferencePeaks): number | null => relative(p.c3d4, p.optistruct)

/** Loadpath's peak displacement against the C3D10 reference (a function, not a tolerance). */
/** A load case as run (it may hold a harness error) or as published. */
type AnyCase = LoadCaseResult | PublishedCase

export const displacementError = (c: AnyCase): number | null =>
  c.loadpath.ran ? relative(c.loadpath.displacement, c.peaks.c3d10) : null

/** Loadpath's run against its own run of the same load case on a finer mesh. */
export const selfConvergence = (
  c: AnyCase,
  finer: AnyCase | undefined,
): { readonly displacement: number | null; readonly vonMises: number | null } | null =>
  c.loadpath.ran && finer?.loadpath.ran === true
    ? {
        displacement: relative(c.loadpath.displacement, finer.loadpath.displacement),
        vonMises: relative(c.loadpath.vonMises, finer.loadpath.vonMises),
      }
    : null

export type Verdict =
  | "agrees"
  | "differs"
  | "converged"
  | "not converged"
  | "not run"
  | "boundary conditions differ"
  | "no reference"
  | "harness error"

/** Whether CalculiX C3D4 on OptiStruct's mesh reproduces OptiStruct, or has not run at all. */
export type BcCheck = "holds" | "differs" | "not run"
export const bcCheck = (p: ReferencePeaks): BcCheck => {
  const error = bcError(p)
  if (error === null) return "not run"
  return Math.abs(error) <= TOLERANCE.bcCheck ? "holds" : "differs"
}

/**
 * Against the C3D10 reference when there is one; otherwise, Loadpath against its own finer run
 * (and its own convergence check). The C3D4 check must hold either way: it is what makes
 * OptiStruct's supports and loads the ones Loadpath was given.
 */
export const verdict = (c: AnyCase, finer?: AnyCase): Verdict => {
  if (!c.loadpath.ran && c.loadpath.stoppedBy === "harness") return "harness error"
  switch (bcCheck(c.peaks)) {
    case "not run":
      return "no reference"
    case "differs":
      return "boundary conditions differ"
    case "holds":
      break
  }
  if (!c.loadpath.ran) return "not run"
  if (c.peaks.c3d10 !== null) {
    const d = displacementError(c)
    const s = c.loadpath.stress
    return d !== null &&
      Math.abs(d) <= TOLERANCE.displacement &&
      s !== null &&
      s.median <= TOLERANCE.stressMedian &&
      Math.abs(s.hotspot.error) <= TOLERANCE.hotspot
      ? "agrees"
      : "differs"
  }
  // Its own convergence check (the hot spots re-solved on a halved mesh) always counts; a run on
  // a finer mesh, when there is one, must also agree.
  if (c.loadpath.convergence.status !== "pass") return "not converged"
  if (finer === undefined) return "converged"
  const self = selfConvergence(c, finer)
  return self !== null &&
    self.displacement !== null &&
    Math.abs(self.displacement) <= TOLERANCE.selfDisplacement &&
    self.vonMises !== null &&
    Math.abs(self.vonMises) <= TOLERANCE.selfVonMises
    ? "converged"
    : "not converged"
}

const quantile = (values: readonly number[], q: number): number | null => {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null
}

const mm = (x: number | null) => (x === null ? "–" : `${num(x)} mm`)
/** The failure `--part references` records for Loadpath, which did not run at all. */
export const NOT_RUN = "not run: --part references"

const outcome = (c: PublishedCase, finer: PublishedCase | undefined): string => {
  if (!c.loadpath.ran && c.loadpath.failure === NOT_RUN) return "Loadpath not run yet"
  if (!c.loadpath.ran) return `**${stage(c.loadpath.failure)} failed**: ${c.loadpath.failure}`
  const v = verdict(c, finer)
  return v === "agrees" || v === "converged" ? v : `**${v}**`
}

/** One bracket's numbers, all four load cases, as the evidence for the linear-tetrahedron gap. */
const evidence = (run: PublishedRun): string[] => [
  row(["Load case", "OptiStruct", "CalculiX C3D4", "CalculiX C3D10", "Loadpath"]),
  row(["---", "---:", "---:", "---:", "---:"]),
  ...run.cases.map((c) =>
    row([
      c.key,
      mm(c.peaks.optistruct),
      `${mm(c.peaks.c3d4)} (${pct(bcError(c.peaks))})`,
      `${mm(c.peaks.c3d10)} (${pct(relative(c.peaks.c3d10, c.peaks.optistruct))})`,
      c.loadpath.ran
        ? `${mm(c.loadpath.displacement)} (${pct(relative(c.loadpath.displacement, c.peaks.optistruct))})`
        : "–",
    ]),
  ),
]

/**
 * The SimJEB section. `runs` holds one run per bracket and mesh size; the first mesh size is the
 * one judged, a second (finer) one is Loadpath's own convergence check.
 */
export const simjebMarkdown = (runs: readonly PublishedRun[], generatedAt: string): string => {
  const judgedMesh = runs[0]?.meshSize ?? ""
  const primary = runs.filter((r) => r.meshSize === judgedMesh)
  const finerRun = (id: number) => runs.find((r) => r.id === id && r.meshSize !== judgedMesh)
  const pairs = primary.flatMap((r) =>
    r.cases.map((c) => ({
      run: r,
      c,
      finer: finerRun(r.id)?.cases.find((f) => f.key === c.key),
    })),
  )
  const count = (v: Verdict) => pairs.filter((p) => verdict(p.c, p.finer) === v).length
  const referenced = pairs.filter((p) => p.c.peaks.c3d10 !== null && p.c.loadpath.ran)
  const selfChecked = pairs.filter((p) => p.c.peaks.c3d10 === null && p.c.loadpath.ran)
  const bcErrors = pairs.flatMap((p) => {
    const e = bcError(p.c.peaks)
    return e === null ? [] : [Math.abs(e)]
  })
  const stiffness = pairs.flatMap((p) => {
    const e = relative(p.c.peaks.c3d10, p.c.peaks.optistruct)
    return e === null ? [] : [e]
  })
  const withReference = new Set(pairs.filter((p) => p.c.peaks.c3d10 !== null).map((p) => p.run.id))
    .size
  const fineMesh = runs.find((r) => r.meshSize !== judgedMesh)?.meshSize ?? null
  const shown =
    primary.find((r) => r.id === 65 && r.cases.some((c) => c.loadpath.ran)) ??
    primary.find((r) => r.cases.some((c) => c.loadpath.ran && c.peaks.c3d10 !== null))
  const out = [
    SIMJEB_START,
    "## Tier 3: SimJEB brackets",
    "",
    `**${count("agrees")} of ${referenced.length} load cases agree with the C3D10 reference; ${count("converged")} of ${selfChecked.length} without one converge** (Loadpath at ${judgedMesh}${fineMesh === null ? "" : ` against ${fineMesh}`}). ${primary.length} brackets, ${pairs.length} load cases: Loadpath ran ${pairs.filter((p) => p.c.loadpath.ran).length}, has not run ${pairs.filter((p) => !p.c.loadpath.ran && p.c.loadpath.failure === NOT_RUN).length} yet and stopped on ${pairs.filter((p) => !p.c.loadpath.ran && p.c.loadpath.failure !== NOT_RUN).length}; the boundary-condition check holds on ${pairs.filter((p) => bcCheck(p.c.peaks) === "holds").length} of ${pairs.length}. Generated by \`bun run bench:simjeb --accept-simjeb-licence --publish\` on ${generatedAt.slice(0, 10)}.`,
    "",
    `Real jet engine bracket designs from SimJEB (${SIMJEB.citation}), each published with an Altair OptiStruct solution for four load cases. Licence: ${SIMJEB.licence}.`,
    "",
    `The published solution uses linear (four-node) tetrahedra, which are too stiff in bending, so it is not the reference. CalculiX run on OptiStruct's own mesh with the same element reproduces it (largest difference ${pct(bcErrors.length === 0 ? null : Math.max(...bcErrors))} over ${bcErrors.length} load cases), which shows the supports and loads are read exactly: the bolt holes fixed through OptiStruct's RBE2 spiders, the pin load spread by its RBE3. The same mesh with ten-node tetrahedra (C3D10) is the reference. Where it fits this machine (${withReference} of ${primary.length} brackets; the rest need more memory than a direct solve may take here), its peak displacement is ${pct(quantile(stiffness, 0.5))} above OptiStruct's at the median (range ${pct(stiffness.length === 0 ? null : Math.min(...stiffness))} to ${pct(stiffness.length === 0 ? null : Math.max(...stiffness))}). OptiStruct's numbers stay in the table but nothing is judged against them.${shown === undefined ? "" : ` Bracket ${shown.id}, all four load cases:`}`,
    "",
    ...(shown === undefined ? [] : [...evidence(shown), ""]),
    `Loadpath runs each bracket from its STEP file: the faces under the deck's coupling nodes, the bolt holes fixed, the pin holes loaded by remote forces at the pin centre (the torsion moment as an exact couple), the deck's material and loads, then \`study.run\`, \`results.summary\` and \`results.probe\`. Against C3D10 it passes with peak displacement within ±${(100 * TOLERANCE.displacement).toFixed(0)} % and von Mises within ${(100 * TOLERANCE.stressMedian).toFixed(0)} % median and ${(100 * TOLERANCE.hotspot).toFixed(0)} % at the hotspot, compared at matched points: the 60 surface points where the C3D10 reference is highest, at least 15 mm from the bolts and 30 mm from the pin, where Loadpath's probe is trusted (outside every region it flags as singular) and where the reference is locally smooth (within 15 % of the median of its mesh neighbours). That last filter is the reference's own singularity hatching: OptiStruct's linear mesh facets the curved fillets, and ten-node elements with straight edges on those facets put stress spikes at the facet kinks, up to twice the smooth value, which no model of the true surface can match. Peaks are not compared across meshes. Without a reference, it converges when its own convergence check passes: the trusted peak von Mises moves less than the product's limit when the mesh around the hot spots is halved and re-solved${fineMesh === null ? "" : `, and its peak displacement and trusted peak von Mises move less than ${(100 * TOLERANCE.selfDisplacement).toFixed(0)} % and ${(100 * TOLERANCE.selfVonMises).toFixed(0)} % from ${judgedMesh} to ${fineMesh}`}.`,
    "",
    row([
      "Bracket",
      "Load case",
      "OptiStruct",
      "C3D4 (BC check)",
      "C3D10 reference",
      `Loadpath ${judgedMesh}`,
      "Stress vs C3D10: median, hotspot",
      ...(fineMesh === null
        ? []
        : [`Loadpath ${judgedMesh} vs ${fineMesh}: displacement, von Mises`]),
      "Convergence check",
      "Outcome",
      "Time",
    ]),
    row([
      "---",
      "---",
      "---:",
      "---:",
      "---:",
      "---:",
      "---:",
      ...(fineMesh === null ? [] : ["---:"]),
      "---:",
      "---",
      "---:",
    ]),
  ]
  for (const r of primary) {
    if (r.cases.length === 0) {
      const why = r.failure ?? "no load cases"
      out.push(
        row([
          String(r.id),
          "all",
          ...Array.from({ length: fineMesh === null ? 6 : 7 }, () => "–"),
          `**${stage(why)} failed**: ${why}`,
          "–",
        ]),
      )
    }
    const tooLarge = r.reference.c3d10.failure?.startsWith("too large") === true
    for (const [i, c] of r.cases.entries()) {
      const finer = finerRun(r.id)?.cases.find((f) => f.key === c.key)
      const lp = c.loadpath.ran ? c.loadpath : null
      const s = lp?.stress ?? null
      const self = selfConvergence(c, finer)
      out.push(
        row([
          i === 0 ? String(r.id) : "",
          c.key,
          mm(c.peaks.optistruct),
          `${mm(c.peaks.c3d4)} (${pct(bcError(c.peaks))})`,
          c.peaks.c3d10 !== null
            ? mm(c.peaks.c3d10)
            : tooLarge
              ? "too large for this machine"
              : "–",
          lp === null
            ? "–"
            : `${mm(lp.displacement)}${c.peaks.c3d10 === null ? "" : ` (${pct(displacementError(c))})`}`,
          s === null ? "–" : `${pct(s.median)}, ${pct(s.hotspot.error)} (${s.trusted} points)`,
          ...(fineMesh === null
            ? []
            : [self === null ? "–" : `${pct(self.displacement)}, ${pct(self.vonMises)}`]),
          lp === null
            ? "–"
            : `${lp.convergence.status}${lp.convergence.growthPct === null ? "" : ` (${lp.convergence.growthPct.toFixed(1)} %)`}`,
          outcome(c, finer),
          `${c.loadpath.seconds.toFixed(0)} s`,
        ]),
      )
    }
  }
  const dispErrors = referenced.map((p) => Math.abs(displacementError(p.c) ?? NaN))
  const stressMedians = referenced.flatMap((p) =>
    p.c.loadpath.ran && p.c.loadpath.stress !== null ? [p.c.loadpath.stress.median] : [],
  )
  const worst = referenced.toSorted(
    (a, b) => Math.abs(displacementError(b.c) ?? 0) - Math.abs(displacementError(a.c) ?? 0),
  )[0]
  out.push(
    "",
    referenced.length === 0
      ? "No load case with a C3D10 reference has run through Loadpath yet."
      : `Against C3D10, over ${referenced.length} load cases: peak displacement |error| median ${pct(quantile(dispErrors, 0.5))}, 90th percentile ${pct(quantile(dispErrors, 0.9))}, worst ${pct(worst === undefined ? null : displacementError(worst.c))}${worst === undefined ? "" : ` (bracket ${worst.run.id}, ${worst.c.key})`}; stress median error, median over cases ${pct(quantile(stressMedians, 0.5))}, 90th percentile ${pct(quantile(stressMedians, 0.9))}.`,
    SIMJEB_END,
  )
  return out.join("\n")
}
