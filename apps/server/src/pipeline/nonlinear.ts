import {
  type MaterialProperties,
  type Nonlinear,
  type NonlinearResult,
  type PlasticLimit,
  type ResultLocation,
  type ResultSummary,
  type SuggestedFix,
  type Vec3,
  curveEnd,
  formatGrowth,
  formatNumber,
  plasticLimitOf,
  plasticLimitSource,
} from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import type { NonlinearControls, SolveResult } from "@loadpath/solver-calculix"
import { type PlasticVerdictInput, strainText } from "@loadpath/study"
import { belowTargetShare } from "./below-target.ts"
import { type Extreme, type Span, spanOver, surfaceNodes } from "./extremes.ts"
import { displacementMagnitude } from "./fields.ts"
import { nodeAt } from "./regions.ts"

/*
 * Nonlinear static on the server (PRD H10): how a study's options become the solver's stepping,
 * and the trust gates and numbers a nonlinear run adds to its summary. Plastic strain is read as
 * stress is: over trusted surface nodes, singular spots left out, compared between meshes; the
 * load must be reached in full; the answer must hold when the largest increment is halved; and
 * plastic strain past the material's data is said. A linear run whose part turns far is told to
 * switch large deformation on.
 */

type Check = ResultSummary["quality"]["checks"][number]

/** The largest increment, a share of the load: ten at least, so plastic flow is followed. */
export const MAX_INCREMENT = 0.1

/** How a study's nonlinear options step the solve; `maxIncrement` halves for the check. */
export const controlsOf = (n: Nonlinear, maxIncrement = MAX_INCREMENT): NonlinearControls => ({
  largeDeformation: n.largeDeformation,
  maxIncrement,
  unload: n.unload,
})

/**
 * The increment-size check's limits: halving the largest increment may move the peak plastic
 * strain by 5% and the largest displacement by 2% (the stress and displacement tolerances the
 * benchmarks hold answers to), and a plastic strain by no more than 0.02% strain outright, below
 * which a relative change says nothing.
 */
const INCREMENT_STRAIN_SHARE = 0.05
const INCREMENT_DISPLACEMENT_SHARE = 0.02
const STRAIN_NOISE = 2e-4

/**
 * Small-deflection theory's limit on rotation, rad: at 0.1 rad a cantilever's linear tip deflection
 * is 0.5% above the elastica's (Bisshopp and Drucker, Quart. Appl. Math. 3 (1945) 272–275; see
 * benchmarks/src/formulas.ts `elasticaTip`), a quarter of the 2% displacement tolerance; at
 * 0.5 rad it is 10% above. Past it a linear run is flagged and large deformation suggested.
 */
export const ROTATION_LIMIT = 0.1

const NODES = 10

const g = (r: readonly number[], i: number): number => r[i] ?? 0

/**
 * Each element's rigid rotation, rad: the skew part of the displacement gradient over its four
 * corners, |½ curl u|. Small-strain theory holds while it stays small.
 */
const elementRotations = (mesh: VolumeMesh, displacement: Float64Array): Float64Array => {
  const count = mesh.elements.length / NODES
  const out = new Float64Array(count)
  const x = (n: number, c: number) => mesh.nodes[3 * n + c] ?? 0
  const u = (n: number, c: number) => displacement[3 * n + c] ?? 0
  for (let e = 0; e < count; e++) {
    const n = [0, 1, 2, 3].map((k) => mesh.elements[NODES * e + k] ?? 0)
    const [n0 = 0, n1 = 0, n2 = 0, n3 = 0] = n
    // Rows of J: edges from corner 0; J⁻¹ maps reference to physical gradients.
    const J = [n1, n2, n3].map((m) => [0, 1, 2].map((c) => x(m, c) - x(n0, c)))
    const D = [n1, n2, n3].map((m) => [0, 1, 2].map((c) => u(m, c) - u(n0, c)))
    const [a = [], b = [], c = []] = J
    const det =
      g(a, 0) * (g(b, 1) * g(c, 2) - g(b, 2) * g(c, 1)) -
      g(a, 1) * (g(b, 0) * g(c, 2) - g(b, 2) * g(c, 0)) +
      g(a, 2) * (g(b, 0) * g(c, 1) - g(b, 1) * g(c, 0))
    if (det === 0) continue
    // inv(J) (columns), so that grad u = inv(J) · D: (∂u_j/∂x_i) = Σ_k inv[i][k] D[k][j].
    const inv = [
      [
        g(b, 1) * g(c, 2) - g(b, 2) * g(c, 1),
        g(a, 2) * g(c, 1) - g(a, 1) * g(c, 2),
        g(a, 1) * g(b, 2) - g(a, 2) * g(b, 1),
      ],
      [
        g(b, 2) * g(c, 0) - g(b, 0) * g(c, 2),
        g(a, 0) * g(c, 2) - g(a, 2) * g(c, 0),
        g(a, 2) * g(b, 0) - g(a, 0) * g(b, 2),
      ],
      [
        g(b, 0) * g(c, 1) - g(b, 1) * g(c, 0),
        g(a, 1) * g(c, 0) - g(a, 0) * g(c, 1),
        g(a, 0) * g(b, 1) - g(a, 1) * g(b, 0),
      ],
    ].map((row) => row.map((v) => v / det))
    const grad = (i: number, j: number) =>
      [0, 1, 2].reduce((s, k) => s + (inv[i]?.[k] ?? 0) * (D[k]?.[j] ?? 0), 0)
    // ω = ½ curl u: (∂u_z/∂y − ∂u_y/∂z, ∂u_x/∂z − ∂u_z/∂x, ∂u_y/∂x − ∂u_x/∂y) / 2.
    const w = [grad(1, 2) - grad(2, 1), grad(2, 0) - grad(0, 2), grad(0, 1) - grad(1, 0)]
    out[e] = Math.hypot(w[0] ?? 0, w[1] ?? 0, w[2] ?? 0) / 2
  }
  return out
}

/** The largest element rotation, rad, and the element's first corner (a place to name). */
export const largestRotation = (
  mesh: VolumeMesh,
  displacement: Float64Array,
): { readonly value: number; readonly at: Vec3 } | null => {
  const rotations = elementRotations(mesh, displacement)
  let worst = -1
  rotations.forEach((r, e) => {
    if (worst < 0 || r > (rotations[worst] ?? 0)) worst = e
  })
  if (worst < 0) return null
  return { value: rotations[worst] ?? 0, at: nodeAt(mesh, mesh.elements[NODES * worst] ?? 0) }
}

/** A linear run that turned past the limit: the rotation check's warning and its fix. */
export const rotationCheck = (rotation: ResultLocation): Check => {
  const fix: SuggestedFix = {
    cmd: "study.set",
    analysis: { type: "static", largeDeformation: true },
  }
  const degrees = (rotation.value * 180) / Math.PI
  return {
    id: "rotation",
    status: "warn",
    message: `The part turns ${formatNumber(degrees, 2)}° at ${rotation.region}, past the ${formatNumber((ROTATION_LIMIT * 180) / Math.PI, 2)}° a small-deflection answer allows: its displacement is off by more than 0.5% and grows with the turn (10% at 29°). Turn large deformation on and run again.`,
    value: rotation.value,
    fix,
  }
}

/** One nonlinear solve's numbers, read on its own mesh. */
export interface NonlinearRun {
  readonly mesh: VolumeMesh
  readonly result: SolveResult
}

/** The increment-size check's second solve: the same model with the largest increment halved. */
export interface IncrementCheckRun {
  readonly maxIncrement: { readonly first: number; readonly second: number }
  readonly first: { readonly plasticStrain: number | null; readonly displacement: number }
  readonly second: { readonly plasticStrain: number | null; readonly displacement: number }
}

/** The peak trusted plastic strain over the surface, and the largest displacement, of a run. */
export const peaksOf = (
  run: NonlinearRun,
  trusted: Uint8Array,
): { readonly plasticStrain: Span | null; readonly displacement: number } => {
  const surface = surfaceNodes(run.mesh)
  const peeq = run.result.nonlinear?.plasticStrain ?? null
  const magnitude = displacementMagnitude(run.result.displacement)
  return {
    plasticStrain: peeq === null ? null : spanOver(run.mesh, peeq, surface, trusted),
    displacement: spanOver(run.mesh, magnitude, surface)?.max.value ?? 0,
  }
}

export interface NonlinearJudgement {
  readonly checks: readonly Check[]
  readonly block: NonlinearResult
  /** What the verdict reads; null without plasticity (the verdict then judges yield). */
  readonly verdict: PlasticVerdictInput | null
  readonly notes: readonly string[]
}

/** What the plastic judgement reads of a node's material. */
export type NodeMaterial = Pick<MaterialProperties, "name" | "plastic" | "elongation">

export interface NonlinearInput {
  readonly options: Nonlinear
  readonly mesh: VolumeMesh
  /** The solve's nonlinear output: its steps, plastic strain and unloaded state. */
  readonly result: Pick<SolveResult, "nonlinear">
  readonly trusted: Uint8Array
  /** The study's own limit, a fraction; null: each material's default (`plasticLimitOf`). */
  readonly limit: number | null
  /**
   * The material at a node: its curve, and its name and elongation for its default limit. A node
   * two bodies share is the one with the lower limit.
   */
  readonly material: (node: number) => NodeMaterial
  /** The peak plastic strain on the first (coarser) mesh; null when no refined re-solve ran. */
  readonly increments: IncrementCheckRun | null
  /** The place a point is, in words. */
  readonly region: (p: Vec3) => string
}

const ratio = (a: number, b: number) => (b > 0 ? a / b - 1 : 0)

/**
 * Each node's material, for its curve and its limit: a node two bodies share (a bonded interface)
 * takes the material with the lower limit, so a joint is judged by its less ductile side.
 */
export const nodeMaterials = (
  mesh: VolumeMesh,
  ofElement: (element: number) => NodeMaterial,
  own: number | null,
): ((node: number) => NodeMaterial) => {
  const table: (NodeMaterial | undefined)[] = []
  const limit = new Map<NodeMaterial, number>()
  const limitOf = (m: NodeMaterial) => limit.get(m) ?? plasticLimitOf(own, m).value
  for (let e = 0; e < mesh.elements.length / NODES; e++) {
    const m = ofElement(e)
    limit.set(m, limitOf(m))
    for (let k = 0; k < NODES; k++) {
      const n = mesh.elements[NODES * e + k] ?? 0
      const was = table[n]
      if (was === undefined || limitOf(m) < limitOf(was)) table[n] = m
    }
  }
  return (node) => table[node] ?? ofElement(0)
}

/** Each node's limit: the study's own, else its material's default, worked out once per material. */
const limitsOf = (input: Pick<NonlinearInput, "limit" | "material">) => {
  const known = new Map<NodeMaterial, PlasticLimit>()
  return (node: number): PlasticLimit => {
    const m = input.material(node)
    const limit = known.get(m) ?? plasticLimitOf(input.limit, m)
    known.set(m, limit)
    return limit
  }
}

/** A plastic strain below a millionth is round-off, not yield. */
const ROUND_OFF = 1e-6

/**
 * The plastic strain that governs: of the trusted surface nodes that yielded, the one furthest
 * past its own material's limit (with one limit everywhere, the largest). Null: stays elastic.
 */
const governingNode = (
  mesh: VolumeMesh,
  peeq: Float64Array,
  surface: Uint32Array,
  trusted: Uint8Array,
  limitAt: (node: number) => PlasticLimit,
): Extreme | null => {
  let best = -1
  let bestShare = -Infinity
  for (const n of surface) {
    const v = peeq[n] ?? 0
    if (trusted[n] !== 1 || !(v > ROUND_OFF)) continue
    const share = v / limitAt(n).value
    if (share > bestShare) [best, bestShare] = [n, share]
  }
  return best < 0 ? null : { node: best, value: peeq[best] ?? 0, at: nodeAt(mesh, best) }
}

/** The trust gates and numbers a nonlinear run adds to its summary (PRD H10). */
export const judgeNonlinear = (input: NonlinearInput): NonlinearJudgement => {
  const { options, mesh, result } = input
  const steps = result.nonlinear?.steps ?? []
  const taken = steps.reduce((s, x) => s + x.increments, 0)
  const cutbacks = steps.reduce((s, x) => s + x.cutbacks, 0)
  const checks: Check[] = [
    {
      id: "increments",
      status: "pass",
      message: `The whole load was applied in ${taken} increments over ${steps.length} step${steps.length === 1 ? "" : "s"}, each converged${cutbacks === 0 ? "" : ` (${cutbacks} cut back and tried again smaller)`}.`,
      value: taken,
    },
  ]
  const surface = surfaceNodes(mesh)
  const peeq = result.nonlinear?.plasticStrain ?? null
  const limitAt = limitsOf(input)
  const peakNode = peeq === null ? null : governingNode(mesh, peeq, surface, input.trusted, limitAt)
  const place = (e: { value: number; at: Vec3 }): ResultLocation => ({
    value: e.value,
    at: e.at,
    region: input.region(e.at),
  })
  // Elastic everywhere: judged against the limit of the most strained place, as when it yields.
  const limitNode =
    peakNode?.node ?? (peeq === null ? null : spanOver(mesh, peeq, surface)?.max.node) ?? 0
  const limit = limitAt(limitNode)
  const curve = peakNode === null ? null : (input.material(peakNode.node).plastic ?? null)
  const end = curve === null ? null : curveEnd(curve)
  if (options.plasticity) {
    const past = peakNode !== null && end !== null && peakNode.value > end
    checks.push(
      peakNode === null
        ? {
            id: "curveRange",
            status: "pass",
            message: "The part stays elastic: no plastic strain to read off a curve.",
          }
        : past
          ? {
              id: "curveRange",
              status: "warn",
              message: `The plastic strain reaches ${strainText(peakNode.value)} at ${input.region(peakNode.at)}, past the stress-strain curve's last point at ${strainText(end)}: CalculiX holds the stress flat beyond it, so the strain there is read on a curve nobody measured, and the material may fail first. Give a curve that reaches further, with its source, or lower the load.`,
              value: peakNode.value,
            }
          : {
              id: "curveRange",
              status: "pass",
              message:
                end === null
                  ? `The curve is perfectly plastic (one point): flat from first yield, with no strain range of its own.`
                  : `The plastic strain (${strainText(peakNode.value)} at most) stays within the curve's data, which reach ${strainText(end)}.`,
              value: peakNode.value,
            },
    )
  }
  const check = input.increments
  if (check !== null) {
    const strainChange =
      check.first.plasticStrain === null || check.second.plasticStrain === null
        ? null
        : {
            share: ratio(check.second.plasticStrain, check.first.plasticStrain),
            absolute: Math.abs(check.second.plasticStrain - check.first.plasticStrain),
          }
    const dispShare = ratio(check.second.displacement, check.first.displacement)
    const strainHeld =
      strainChange === null ||
      Math.abs(strainChange.share) <= INCREMENT_STRAIN_SHARE ||
      strainChange.absolute <= STRAIN_NOISE
    const dispHeld = Math.abs(dispShare) <= INCREMENT_DISPLACEMENT_SHARE
    const said = [
      `the largest displacement moved ${formatGrowth(dispShare * 100)}`,
      ...(strainChange === null ||
      check.first.plasticStrain === null ||
      check.second.plasticStrain === null
        ? []
        : [
            `the peak plastic strain went from ${strainText(check.first.plasticStrain)} to ${strainText(check.second.plasticStrain)}`,
          ]),
    ].join(" and ")
    const halving = `with the largest load step halved (${formatNumber(check.maxIncrement.first * 100)}% to ${formatNumber(check.maxIncrement.second * 100)}% of the load)`
    checks.push(
      strainHeld && dispHeld
        ? {
            id: "incrementSize",
            status: "pass",
            message: `The answer held ${halving}: ${said} (limits 2% and 5%).`,
            value: dispShare * 100,
          }
        : {
            id: "incrementSize",
            status: "warn",
            message: `The answer depends on the load step: ${halving}, ${said} (limits 2% and 5%). Treat the numbers as approximate.`,
            value: dispShare * 100,
          },
    )
  }
  const unloadedState = result.nonlinear?.unloaded ?? null
  const unloaded =
    unloadedState === null
      ? null
      : (() => {
          const set = spanOver(mesh, displacementMagnitude(unloadedState.displacement), surface)
          const residual = spanOver(mesh, unloadedState.vonMises, surface, input.trusted)
          return {
            permanentSet: place(set?.max ?? { value: 0, at: [0, 0, 0] }),
            residualStress: residual === null ? null : place(residual.max),
          }
        })()
  const yielded =
    peeq === null
      ? 0
      : belowTargetShare(
          mesh,
          peeq.map((v) => -v),
          input.trusted,
          -1e-6,
        )
  const block: NonlinearResult = {
    plasticity: options.plasticity,
    largeDeformation: options.largeDeformation,
    reached: 1,
    plasticStrain: options.plasticity
      ? {
          peak: peakNode === null ? null : place(peakNode),
          trusted: true,
          limit,
          curveEnd: end,
          yieldedShare: yielded,
        }
      : null,
    unloaded,
    incrementCheck:
      check === null
        ? null
        : {
            maxIncrement: check.maxIncrement,
            displacement: {
              first: check.first.displacement,
              second: check.second.displacement,
            },
            plasticStrain:
              check.first.plasticStrain === null || check.second.plasticStrain === null
                ? null
                : { first: check.first.plasticStrain, second: check.second.plasticStrain },
          },
  }
  const notes = [
    ...(options.plasticity && limit.from !== "study" ? [plasticLimitSource(limit)] : []),
    // A typical curve is not a design minimum: what yields on it behaves typically, no more.
    ...(peakNode !== null && curve?.basis === "typical"
      ? [
          `${input.material(peakNode.node).name} yields on MIL-HDBK-5J's typical stress-strain curve, not a design minimum: these plastic results are typical behaviour, not a design allowable.`,
        ]
      : []),
    ...(options.largeDeformation
      ? [
          "Large deformation is followed: loads keep their direction as the part deflects (a pressure does not turn with its face).",
        ]
      : []),
  ]
  return {
    checks,
    block,
    verdict: options.plasticity
      ? {
          peak:
            peakNode === null ? null : { value: peakNode.value, region: input.region(peakNode.at) },
          limit,
          permanentSet: unloaded?.permanentSet.value ?? null,
        }
      : null,
    notes,
  }
}
