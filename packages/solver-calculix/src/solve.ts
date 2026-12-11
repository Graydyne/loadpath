import { temperatureCards, temperaturePart, temperatureProblem } from "./parts/temperature.ts"
import { writeFile } from "node:fs/promises"
import { totalmem } from "node:os"
import { join } from "node:path"
import { SOLVER_NAMES, formatPoint, formatVector } from "@loadpath/contracts"
import { type ToolServices, Tools } from "@loadpath/tools"
import { Effect, Result } from "effect"
import {
  compileConstraints,
  freeRigidMotions,
  supportEquations,
  type FreeMotion,
} from "./constraints.ts"
import { allocator } from "./connectors/nodes.ts"
import { compileConnectors, connectorProblem, withoutHeld } from "./connectors/table.ts"
import { repeatedDependent } from "./dependents.ts"
import { reactionSetName } from "./cards.ts"
import { writeDeck } from "./deck.ts"
import { nodeAt } from "./faces.ts"
import { compileLoads } from "./loads.ts"
import { norm, principal, scale, sub, vonMises } from "./math.ts"
import { checkLoad, loadParts } from "./parts/loads.ts"
import { checkSupport, supportParts } from "./parts/supports.ts"
import { badRequest, finiteVec } from "./parts/types.ts"
import { ccxSolvers } from "./capabilities.ts"
import { type DeckResult, solveDeck } from "./runner.ts"
import { compileTie, heldPart, tieMisses } from "./ties.ts"
import {
  compileContact,
  contactOutput,
  pairResults,
  stabiliserPart,
  stabilisers,
} from "./contact.ts"
import { type Stepping, incremental, loadedStep, staticSteps } from "./static-step.ts"
import {
  solverError,
  type Connector,
  type ElementFace,
  type IncrementProgress,
  type LinearSolver,
  type SolveRequest,
  type SolveResult,
  type SolverError,
  type StageTimings,
  type Vec3,
} from "./types.ts"
import { densityOf, hasPlastic, materialsProblem } from "./materials.ts"

/**
 * The solve's stage timings and size, written next to the deck and the solver log (JSON), so a
 * slow run can be read back from its work directory (`bun run bench --timings` does).
 */
export const TIMINGS_FILE = "job.timings.json"

/** Displacements larger than this many model sizes mean the solver hit a near-singular matrix. */
const RUNAWAY_DISPLACEMENT = 1e3

/**
 * SPOOLES peak memory, fitted to measurements of this ccx build (C3D10, 8 threads):
 * 1.05 GB at 53k nodes, 2.9 GB at 99k, 9.2 GB at 262k. Grows as nodes^1.2; 15% margin.
 */
const SPOOLES_BYTES_AT_99K_NODES = 2.9e9
const SPOOLES_MEMORY_EXPONENT = 1.2
const SPOOLES_MARGIN = 1.15
/** Leave the rest of RAM to the OS, the app and Gmsh. */
const SOLVER_MEMORY_SHARE = 0.6

const estimateSpoolesBytes = (nodeCount: number): number =>
  SPOOLES_MARGIN * SPOOLES_BYTES_AT_99K_NODES * (nodeCount / 98_930) ** SPOOLES_MEMORY_EXPONENT

/**
 * PaStiX peak memory of the LDL^T build (scripts/build-ccx-pastix.sh; C3D10, 8 threads): the
 * upper envelope of ccx's peak memory footprint on eight models from 24k to 299k nodes
 * (test/pastix-memory.json, scripts/measure-solver-memory.sh), with a 1.3x margin over the
 * highest. A solid shaft sets it at 100k nodes (2.23 GB); a SimJEB bracket at 299k nodes peaks at
 * 5.8 GB against an estimate of 7.7 GB. A solid part grows faster (nodes^1.36 on the shaft, 42k to
 * 101k), so past about 200k nodes of a solid part the margin is gone; the 40% of RAM left to the
 * rest (SOLVER_MEMORY_SHARE) absorbs that, and automatic meshes of a solid stay near 100k nodes.
 */
const PASTIX_BYTES_AT_100K_NODES = 2.2e9
const PASTIX_MEMORY_EXPONENT = 0.9
const PASTIX_MARGIN = 1.3

export const estimatePastixBytes = (nodeCount: number): number =>
  PASTIX_MARGIN * PASTIX_BYTES_AT_100K_NODES * (nodeCount / 100_000) ** PASTIX_MEMORY_EXPONENT

/**
 * Default linear solver among those the ccx binary has (`ccxSolvers`). PaStiX (direct,
 * multithreaded, single-precision factor refined to double accuracy) is several times faster than
 * SPOOLES, so it comes first; then SPOOLES; each only while its memory estimate fits. Past that,
 * ITERATIVE SCALING (diagonally scaled CG, measured 0.18 GB at 53k nodes) avoids swapping; it
 * matches the direct solvers to 4 digits but is several times slower.
 */
export const chooseSolver = (
  nodeCount: number,
  available: ReadonlySet<LinearSolver>,
  memoryBytes: number = totalmem(),
): LinearSolver => {
  const fits = (bytes: number) => bytes <= SOLVER_MEMORY_SHARE * memoryBytes
  if (available.has("pastix") && fits(estimatePastixBytes(nodeCount))) return "pastix"
  if (available.has("spooles") && fits(estimateSpoolesBytes(nodeCount))) return "spooles"
  return "iterative-scaling"
}

/**
 * Whether the request is an incremental solve (contact, plasticity, large deformation), which
 * factorises once per iteration. PaStiX is not used for one: ccx 2.24 with PaStiX 6.4 kept growing
 * over the iterations until it was stopped at the 19.3 GB memory cap, on a 4,700-element
 * frictional block after 120 iterations (friction-block-hold) and on a frictionless line contact
 * after 30 (hertz-cylinder-flat, 2026-12-10), while SPOOLES solved the same decks to the end. A
 * plastic or large-deformation solve iterates the same way, so it takes SPOOLES too.
 */
const iterates = (req: Pick<SolveRequest, "contacts" | "nonlinear">): boolean =>
  req.contacts.length > 0 || req.nonlinear !== undefined

/**
 * The solver to run again with after `solver` failed with `error`: SPOOLES, once, when the failure
 * was the linear solver's (a crash, an error, no convergence) and the binary has SPOOLES; null
 * when the failure is the model's or SPOOLES itself failed.
 */
export const fallbackSolver = (
  solver: LinearSolver,
  error: SolverError,
  available: ReadonlySet<LinearSolver>,
): LinearSolver | null =>
  error.linearSolverFault === true && solver !== "spooles" && available.has("spooles")
    ? "spooles"
    : null

/** What a person reads when the result came from SPOOLES after `fallback.from` failed. */
export const fallbackWarning = (
  fallback: { readonly from: LinearSolver; readonly reason: string },
  ran: LinearSolver,
): string =>
  `${fallback.from === "pastix" ? "PaStiX, the fast solver," : `The ${SOLVER_NAMES[fallback.from]} solver`} failed on this model, so it was solved again with ${SOLVER_NAMES[ran]}: the same answer, only slower. (${fallback.reason})`

/** Check the request once at the boundary; everything after this trusts its indices and numbers. */
export const validate = (req: SolveRequest): SolverError | undefined => {
  const { mesh } = req
  const nodeCount = mesh.nodes.length / 3
  const elementCount = mesh.elements.length / 10
  if (!Number.isInteger(nodeCount) || !Number.isInteger(elementCount) || elementCount === 0) {
    return badRequest(
      `The mesh arrays have the wrong length (${mesh.nodes.length} coordinates, ${mesh.elements.length} element entries).`,
      "Pass xyz per node and 10 node indices per C3D10 element.",
    )
  }
  if (!mesh.nodes.every(Number.isFinite)) {
    return badRequest("The mesh has non-finite node coordinates.", "Re-mesh the part.")
  }
  if (mesh.elements.some((n) => n >= nodeCount)) {
    return badRequest(
      "An element refers to a node index past the end of the node array.",
      "Re-mesh the part.",
    )
  }
  const materialsWrong = materialsProblem(req.materials, elementCount)
  if (materialsWrong !== null) {
    return badRequest(
      materialsWrong,
      "Use E > 0 MPa, -1 < ν < 0.5 and density ≥ 0 t/mm³ (steel: 210000 MPa, 0.3, 7.85e-9), and one material index per element.",
    )
  }
  for (const [i, support] of req.supports.entries()) {
    if (
      support.nodes.length === 0 ||
      support.nodes.some((n) => !Number.isInteger(n) || n < 0 || n >= nodeCount)
    ) {
      return badRequest(
        `Support ${i} has no nodes or a node index out of range.`,
        "Resolve the support to mesh nodes of this mesh.",
      )
    }
    const invalid = checkSupport(support, i)
    if (invalid !== undefined) return invalid
  }
  for (const [i, load] of req.loads.entries()) {
    const invalid = checkLoad(load, i, { elementCount, materials: req.materials })
    if (invalid !== undefined) return invalid
  }
  for (const [i, connector] of req.connectors.entries()) {
    const invalid = connectorProblem(connector, i, nodeCount)
    if (invalid !== undefined) return invalid
  }
  for (const [i, tie] of req.ties.entries()) {
    const faceOk = ([e, f]: ElementFace) =>
      Number.isInteger(e) && e >= 0 && e < elementCount && f >= 1 && f <= 4
    if (
      !(Number.isFinite(tie.gap) && tie.gap >= 0) ||
      tie.sides.some((side) => side.length === 0 || !side.every(faceOk))
    )
      return badRequest(
        `Tie ${i} has a side with no element faces, a face out of range, or a gap that is not a finite number of mm ≥ 0.`,
        "Resolve both sides of the bonded pair to element faces of this mesh, and pass the measured gap.",
      )
  }
  for (const [i, pair] of req.contacts.entries()) {
    const faceOk = ([e, f]: ElementFace) =>
      Number.isInteger(e) && e >= 0 && e < elementCount && f >= 1 && f <= 4
    if (
      pair.sides.some((side) => side.length === 0 || !side.every(faceOk)) ||
      (pair.friction !== null && !(Number.isFinite(pair.friction) && pair.friction > 0))
    )
      return badRequest(
        `Contact ${i} has a side with no element faces, a face out of range, or a friction coefficient that is not a number above 0.`,
        "Resolve both sides of the contact pair to element faces of this mesh; pass null for frictionless.",
      )
  }
  if (req.penaltyScale !== undefined && !(req.penaltyScale > 0))
    return badRequest("The penalty scale must be above 0.", "Leave it out, or pass 10.")
  if (hasPlastic(req.materials) && req.nonlinear === undefined)
    return badRequest(
      "A material has a plastic curve but the request does not say how to step the load.",
      "Pass `nonlinear` with the largest increment (0.1), or leave the curve out for a linear solve.",
    )
  const most = req.nonlinear?.maxIncrement
  if (most !== undefined && !(most > 0 && most <= 1))
    return badRequest(
      "The largest increment must be a share of the load above 0 and at most 1.",
      "Pass 0.1, or 0.05 to check the answer against smaller increments.",
    )
  if (req.temperature !== undefined)
    return temperatureProblem(req.temperature, req.materials, nodeCount)
  return undefined
}

/**
 * Reads a solve's log as it is printed and says how far it has got: the step (ccx's " STEP 2"
 * line, or for a log without one a new step when increment 1 starts again) and, for a contact
 * solve, the increment and the share of its load being applied.
 */
export const incrementWatcher = (
  steps: number,
  report: (p: IncrementProgress) => void,
): ((chunk: string) => void) => {
  let pending = ""
  let step = 0
  let increment = 0
  let headed = false
  return (chunk) => {
    const lines = (pending + chunk).split("\n")
    pending = lines.pop() ?? ""
    for (const line of lines) {
      const header = /^\s*STEP\s+(\d+)\s*$/.exec(line)
      if (header !== null) {
        headed = true
        step = Math.min(steps, Math.max(1, Number(header[1])))
        increment = 0
        report({ step, steps, increment: null, stepTime: null })
        continue
      }
      const inc = /^\s*increment\s+(\d+)\s+attempt\s+(\d+)/.exec(line)
      if (inc !== null) {
        const n = Number(inc[1])
        if (!headed && n === 1 && Number(inc[2]) === 1) step = Math.min(steps, step + 1)
        increment = n
        continue
      }
      const time = /^\s*actual step time=\s*(\S+)/.exec(line)
      if (time !== null && step > 0) {
        const stepTime = Math.min(1, Math.max(0, Number(time[1])))
        if (Number.isFinite(stepTime)) report({ step, steps, increment, stepTime })
      }
    }
  }
}

/** The free motions in words: "slide along +X; rotate about the axis +Z through (0, 0, 0)". */
export const describeFreeMotion = (motions: readonly FreeMotion[]): string =>
  motions
    .map((m) =>
      m.kind === "translation"
        ? `slide along ${formatVector(m.direction)}`
        : `rotate about the axis ${formatVector(m.direction)} through ${formatPoint(m.through ?? [0, 0, 0])}`,
    )
    .join("; ")

/** A model the supports leave free to move (`free` non-empty), refused before ccx runs. */
export const notHeldError = (free: readonly FreeMotion[], supports: number): SolverError => {
  const bodies = new Set(free.map((m) => m.body)).size
  return solverError(
    "RigidBodyMotion",
    `The supports do not hold the part${bodies > 1 ? ` (${bodies} bodies)` : ""}: it can still ${describeFreeMotion(free)}.`,
    supports === 0
      ? "Add a support: fix a face, or pin a hole and support a second face."
      : "Add or change supports so these motions are blocked: for example fix a face, or add a sliding support whose normal points along the free direction.",
  )
}

/**
 * A nonlinear solve's own results: its steps' increments, the plastic strain at the end (after
 * unloading, when there is an unload step) and the unloaded state; null for a request without
 * `nonlinear`, or why it cannot be read.
 */
const nonlinearOutput = (
  req: SolveRequest,
  stepping: Stepping,
  run: DeckResult,
): SolveResult["nonlinear"] | string => {
  if (req.nonlinear === undefined) return null
  if (run.increments === null) return "the .sta file was not read"
  const final = run.unloaded ?? run
  if (stepping.plastic && final.plasticStrain === null)
    return "the .frd file has no equivalent plastic strain (PE) block"
  const unloaded =
    run.unloaded === null
      ? null
      : {
          displacement: run.unloaded.displacement,
          vonMises: vonMisesOf(run.unloaded.stress),
        }
  return { steps: run.increments, plasticStrain: final.plasticStrain, unloaded }
}

/** Von Mises per node from 6 stress components per node. */
const vonMisesOf = (stress: Float64Array): Float64Array => {
  const out = new Float64Array(stress.length / 6)
  for (let i = 0; i < out.length; i++) {
    const s = stress.subarray(6 * i, 6 * i + 6)
    out[i] = vonMises(s[0] ?? 0, s[1] ?? 0, s[2] ?? 0, s[3] ?? 0, s[4] ?? 0, s[5] ?? 0)
  }
  return out
}

/** Each node reports its reaction under the first support that holds it. */
const exclusiveSets = (req: SolveRequest): number[][] => {
  const claimed = new Set<number>()
  return req.supports.map((s) => {
    const own = [...new Set(s.nodes)].filter((n) => !claimed.has(n)).toSorted((a, b) => a - b)
    own.forEach((n) => claimed.add(n))
    return own
  })
}

const modelSize = (req: SolveRequest): number => {
  let lo: Vec3 = [Infinity, Infinity, Infinity]
  let hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < req.mesh.nodes.length / 3; i++) {
    const x = nodeAt(req.mesh, i)
    lo = [Math.min(lo[0], x[0]), Math.min(lo[1], x[1]), Math.min(lo[2], x[2])]
    hi = [Math.max(hi[0], x[0]), Math.max(hi[1], x[1]), Math.max(hi[2], x[2])]
  }
  return norm(sub(hi, lo))
}

/**
 * Linear static analysis of a C3D10 mesh with CalculiX: writes the deck, runs ccx, reads the
 * results. Under-constrained models fail with `RigidBodyMotion` before ccx runs.
 */
export const solveLinearStatic = (
  req: SolveRequest,
): Effect.Effect<SolveResult, SolverError, ToolServices> =>
  Effect.gen(function* () {
    const started = performance.now()
    const invalid = validate(req)
    if (invalid !== undefined) return yield* Effect.fail(invalid)

    const supports = supportParts(req.mesh, req.supports)
    const constraints = compileConstraints(supports)
    const loadPartsOrError = loadParts(req.mesh, req.loads)
    if (Result.isFailure(loadPartsOrError)) return yield* Effect.fail(loadPartsOrError.failure)
    const heldBySupports = new Set(constraints.rows.map((r) => r.node))
    const released: Connector[] = []
    for (const [i, c] of req.connectors.entries()) {
      const next = withoutHeld(c, i, heldBySupports)
      if ("_tag" in next) return yield* Effect.fail(next)
      released.push(next)
    }
    // One allocator for every node and element past the mesh: connectors, then contact springs.
    const extra = allocator(req.mesh)
    const connectors = compileConnectors(released, req.mesh, extra)
    const spiders = new Set(connectors.flatMap((c) => c.dependent))
    const use = {
      held: new Set(constraints.spc.map((c) => c.node)),
      loaded: new Set(loadPartsOrError.success.flatMap((p) => [...(p.nodalForces?.keys() ?? [])])),
      dependent: new Set([...constraints.equations.map((e) => e.node), ...spiders]),
    }
    const ties = req.ties.map((tie, i) => compileTie(tie, i, req.mesh, use))
    const joins = [...ties.map((t) => t.joins), ...connectors.flatMap((c) => c.joins)]
    const couplings = connectors.flatMap((c) => c.couplings)
    const repeated = repeatedDependent({
      spc: constraints.spc,
      equations: [
        ...supportEquations(constraints),
        ...connectors.flatMap((c) => c.part.equations ?? []),
      ],
      tieSlaves: ties.map((t) => [...t.slaveArea.keys()]),
      spiders,
    })
    if (repeated !== undefined) return yield* Effect.fail(repeated)
    const contacts = req.contacts.map((pair, i) =>
      compileContact(pair, i, req.mesh, req.materials, use.held, req.penaltyScale ?? 1),
    )
    // A body only contact holds gets grounded springs; the summary judges whether they carried it.
    const stabilised = stabilisers(req.mesh, req.materials, constraints, joins, couplings, contacts)
    const springHeld = new Set(stabilised.map((s) => s.component))
    const free = freeRigidMotions(req.mesh, constraints, joins, couplings).filter(
      (m) => !springHeld.has(m.body),
    )
    if (free.length > 0) return yield* Effect.fail(notHeldError(free, req.supports.length))
    const parts = [
      ...supports,
      ...loadPartsOrError.success,
      ...ties.map((t) => t.part),
      ...connectors.map((c) => c.part),
      ...contacts.map((c) => c.part),
      ...(stabilised.length === 0 ? [] : [stabiliserPart(stabilised, req.mesh, extra)]),
      ...(req.temperature === undefined ? [] : [temperaturePart(req.temperature)]),
    ]
    const stepping: Stepping = {
      contact: contacts.length > 0,
      nonlinear: req.nonlinear ?? null,
      plastic: hasPlastic(req.materials),
    }
    const steps = staticSteps(parts, stepping)
    const contactReading =
      contacts.length === 0
        ? undefined
        : {
            pairs: contacts.map((c) => ({ slave: c.slaveName, master: c.masterName })),
            steps,
          }
    const onLog =
      (!incremental(stepping) && steps === 1) || req.onIncrement === undefined
        ? undefined
        : incrementWatcher(steps, req.onIncrement)
    const loads = compileLoads(req.mesh, loadPartsOrError.success, densityOf(req.materials))

    const reactionSets = exclusiveSets(req)
    const nodeCount = req.mesh.nodes.length / 3
    const elementCount = req.mesh.elements.length / 10
    const { ccx } = yield* Tools
    const available = ccx === null ? new Set<LinearSolver>() : yield* ccxSolvers(ccx)
    const solver =
      req.solver ??
      (iterates(req) && available.has("spooles") ? "spooles" : chooseSolver(nodeCount, available))
    if (ccx !== null && !available.has(solver)) {
      return yield* Effect.fail(
        solverError(
          "ToolMissing",
          `This CalculiX (${ccx}) cannot run the ${solver} solver.`,
          solver === "pastix"
            ? "Run scripts/setup-tools.sh --with-pastix, or choose another solver."
            : "Run scripts/setup-tools.sh, or set LOADPATH_CCX to a full CalculiX build.",
        ),
      )
    }
    const prepared = performance.now()
    let formatMs = 0
    const attempt = (with_: LinearSolver) =>
      Effect.suspend(() => {
        const formatStart = performance.now()
        const deck = writeDeck({
          mesh: req.mesh,
          materials: req.materials,
          constraints,
          loads,
          reactionSets,
          solver: with_,
          parts,
          stepping,
          ...(req.temperature === undefined
            ? {}
            : { materialCards: temperatureCards(req.temperature) }),
        })
        formatMs += performance.now() - formatStart
        return solveDeck({
          deck,
          workDir: req.workDir,
          nodeCount,
          elementCount,
          ...(req.threads === undefined ? {} : { threads: req.threads }),
          ...(req.timeoutMs === undefined ? {} : { timeoutMs: req.timeoutMs }),
          ...(contactReading === undefined ? {} : { contact: contactReading }),
          steps: {
            count: steps,
            first: parts.some((p) => p.twoStep !== undefined),
            loaded: loadedStep(parts, stepping),
            unload: stepping.nonlinear?.unload === true,
            incremental: incremental(stepping),
          },
          ...(onLog === undefined ? {} : { onLog }),
          locateElement: (e) => {
            let c: Vec3 = [0, 0, 0]
            for (let k = 0; k < 4; k++) {
              const x = nodeAt(req.mesh, req.mesh.elements[10 * e + k] ?? 0)
              c = [c[0] + x[0], c[1] + x[1], c[2] + x[2]]
            }
            return scale(c, 1 / 4)
          },
        })
      })
    const first = yield* Effect.result(attempt(solver))
    let ran = solver
    let fallback: SolveResult["fallback"] = null
    let ccxMsBefore = 0
    let run
    if (first._tag === "Success") run = first.success
    else {
      const retryWith = fallbackSolver(solver, first.failure, available)
      if (retryWith === null) return yield* Effect.fail(first.failure)
      ccxMsBefore = performance.now() - prepared - formatMs
      run = yield* attempt(retryWith)
      fallback = { from: solver, reason: first.failure.message }
      ran = retryWith
    }
    const warnings =
      fallback === null ? run.warnings : [fallbackWarning(fallback, ran), ...run.warnings]

    const postStart = performance.now()
    let maxDisplacement = 0
    for (let i = 0; i < nodeCount; i++) {
      const u = Math.hypot(
        run.displacement[3 * i] ?? NaN,
        run.displacement[3 * i + 1] ?? NaN,
        run.displacement[3 * i + 2] ?? NaN,
      )
      maxDisplacement = Number.isFinite(u) ? Math.max(maxDisplacement, u) : Infinity
    }
    if (maxDisplacement > RUNAWAY_DISPLACEMENT * modelSize(req)) {
      return yield* Effect.fail(
        solverError(
          "RigidBodyMotion",
          "The solver returned runaway displacements: part of the model is not held (nearly singular stiffness).",
          "Check that every body is supported and connected; add a support that blocks the remaining motion.",
          run.logTail,
        ),
      )
    }

    const vm = new Float64Array(nodeCount)
    const principalStress = new Float64Array(3 * nodeCount)
    for (let i = 0; i < nodeCount; i++) {
      const s = run.stress.subarray(6 * i, 6 * i + 6)
      const [xx, yy, zz, xy, yz, zx] = [
        s[0] ?? 0,
        s[1] ?? 0,
        s[2] ?? 0,
        s[3] ?? 0,
        s[4] ?? 0,
        s[5] ?? 0,
      ]
      vm[i] = vonMises(xx, yy, zz, xy, yz, zx)
      principalStress.set(principal(xx, yy, zz, xy, yz, zx), 3 * i)
    }
    // ccx's RF is the internal force at a node; remove the loads that act on supported nodes. At a
    // held node of a tie, keep only what its support takes (heldPart).
    const tied = new Set(ties.flatMap((t) => t.joins))
    const rowsAt = new Map<number, Vec3[]>()
    for (const { node, row } of constraints.rows)
      if (tied.has(node)) rowsAt.set(node, [...(rowsAt.get(node) ?? []), row])
    // The first step of a two-step deck carries no applied loads: its RF is the reaction alone.
    const noLoads: ReadonlyMap<number, Vec3> = new Map()
    const reactionsOf = (
      printed: Pick<DeckResult, "totals" | "nodeForces">,
      applied: ReadonlyMap<number, Vec3>,
    ) => {
      const tieShare = (n: number): Vec3 => {
        const rows = rowsAt.get(n)
        const rf = printed.nodeForces.get(n) ?? [NaN, NaN, NaN]
        return rows === undefined ? [0, 0, 0] : sub(rf, heldPart(rows, rf))
      }
      const totals = reactionSets.map((nodes, i): Vec3 => {
        if (nodes.length === 0) return [0, 0, 0]
        let r: Vec3 = printed.totals.get(reactionSetName(i)) ?? [NaN, NaN, NaN]
        for (const n of nodes) r = sub(r, applied.get(n) ?? [0, 0, 0])
        for (const n of nodes) if (tied.has(n)) r = sub(r, tieShare(n))
        return r
      })
      const nodal = new Map<number, Vec3>()
      for (const n of reactionSets.flat()) {
        const rf = sub(
          printed.nodeForces.get(n) ?? [NaN, NaN, NaN],
          tied.has(n) ? tieShare(n) : [0, 0, 0],
        )
        nodal.set(n, sub(rf, applied.get(n) ?? [0, 0, 0]))
      }
      return { totals, nodal }
    }
    const { totals: reactions, nodal: nodalReactions } = reactionsOf(
      run,
      loads.equivalentNodalForces,
    )
    const firstReactions = run.first === null ? null : reactionsOf(run.first.printed, noLoads)
    if (
      [...reactions, ...(firstReactions?.totals ?? [])].some((r) => !finiteVec(r)) ||
      [...nodalReactions.values()].some((r) => !finiteVec(r))
    ) {
      return yield* Effect.fail(
        solverError(
          "ResultsUnreadable",
          "CalculiX did not print a reaction for every supported node.",
          "Run the study again; if it repeats, report it with the deck in the work directory.",
          run.logTail,
        ),
      )
    }
    const connectorForces = connectors.map((c) =>
      c.read({
        nodeForces: run.nodeForces,
        nodeDisplacements: run.nodeDisplacements,
        loads: loads.equivalentNodalForces,
      }),
    )
    const firstConnectors =
      run.first === null
        ? null
        : connectors.map((c) =>
            c.read({
              nodeForces: run.first?.printed.nodeForces ?? new Map(),
              nodeDisplacements: run.first?.printed.nodeDisplacements ?? new Map(),
              loads: noLoads,
            }),
          )
    const unread = [...connectorForces, ...(firstConnectors ?? [])].findIndex(
      (c) =>
        c.ends.some((e) => !finiteVec(e.force) || !finiteVec(e.moment)) ||
        (c.relative !== null && !(finiteVec(c.relative.u) && finiteVec(c.relative.theta))) ||
        (c.pretension !== null && !Number.isFinite(c.pretension)),
    )
    if (unread >= 0) {
      return yield* Effect.fail(
        solverError(
          "ResultsUnreadable",
          `CalculiX did not print the forces at connector ${(unread % connectors.length) + 1}'s faces${unread >= connectors.length ? " at the end of the first step" : ""}.`,
          "Run the study again; if it repeats, report it with the deck in the work directory.",
          run.logTail,
        ),
      )
    }
    const nonlinear = nonlinearOutput(req, stepping, run)
    if (typeof nonlinear === "string") {
      return yield* Effect.fail(
        solverError(
          "ResultsUnreadable",
          `CalculiX finished but its results could not be read: ${nonlinear}.`,
          "Run the study again; if it repeats, report it with the deck in the work directory.",
          run.logTail,
        ),
      )
    }
    const timings: StageTimings = {
      prepareMs: prepared - started,
      deckWriteMs: formatMs + run.timings.writeMs,
      ccxMs: ccxMsBefore + run.timings.ccxMs,
      readMs: run.timings.readMs,
      postMs: performance.now() - postStart,
    }
    // Diagnostics only: a work directory that cannot take the file does not fail a good solve.
    yield* Effect.promise(() =>
      writeFile(
        join(req.workDir, TIMINGS_FILE),
        JSON.stringify({
          solver: ran,
          ...(fallback === null ? {} : { fallbackFrom: fallback.from }),
          nodes: nodeCount,
          elements: elementCount,
          ...timings,
        }),
      ).catch(() => undefined),
    )
    return {
      displacement: run.displacement,
      stress: run.stress,
      vonMises: vm,
      principal: principalStress,
      elementPeakVonMises: run.elementPeakVonMises,
      integrationStress: run.integrationStress,
      reactions,
      appliedTotal: loads.appliedTotal,
      nodalReactions,
      nodalLoads: loads.equivalentNodalForces,
      warnings,
      tieMisses: tieMisses(ties, run.untied),
      connectors: connectorForces,
      firstStep:
        run.first === null || firstConnectors === null || firstReactions === null
          ? null
          : {
              connectors: firstConnectors,
              reactions: firstReactions.totals,
              contacts: run.first.contact === null ? [] : pairResults(contacts, run.first.contact),
            },
      contact:
        run.contact === null
          ? null
          : contactOutput(contacts, stabilised, run.contact, run.displacement),
      nonlinear,
      logTail: run.logTail,
      wallTimeMs: performance.now() - started,
      solver: ran,
      fallback,
      timings,
    }
  })
