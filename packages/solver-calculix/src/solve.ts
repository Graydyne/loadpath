import { writeFile } from "node:fs/promises"
import { totalmem } from "node:os"
import { join } from "node:path"
import {
  BEARING_AXIAL_TOLERANCE,
  SOLVER_NAMES,
  formatNumber,
  formatPoint,
  formatVector,
} from "@loadpath/contracts"
import { type ToolServices, Tools } from "@loadpath/tools"
import { Effect } from "effect"
import { compileConstraints, freeRigidMotions, type FreeMotion } from "./constraints.ts"
import { reactionSetName } from "./cards.ts"
import { writeDeck } from "./deck.ts"
import { compileLoads, nodeAt, type LoadProblem } from "./loads.ts"
import { dot, norm, principal, scale, sub, unit, vonMises } from "./math.ts"
import { ccxSolvers } from "./capabilities.ts"
import { solveDeck } from "./runner.ts"
import {
  solverError,
  type ElementFace,
  type LinearSolver,
  type SolveRequest,
  type SolveResult,
  type SolverError,
  type StageTimings,
  type Vec3,
} from "./types.ts"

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

export const estimateSpoolesBytes = (nodeCount: number): number =>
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

const badRequest = (message: string, fix: string) => solverError("BadRequest", message, fix)

const finiteVec = (v: Vec3) => v.every(Number.isFinite)

/** Check the request once at the boundary; everything after this trusts its indices and numbers. */
const validate = (req: SolveRequest): SolverError | undefined => {
  const { mesh, material } = req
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
  if (!(material.E > 0) || !(material.nu > -1 && material.nu < 0.5) || !(material.density >= 0)) {
    return badRequest(
      `Material values are out of range (E ${material.E} MPa, ν ${material.nu}, density ${material.density} t/mm³).`,
      "Use E > 0 MPa, -1 < ν < 0.5 and density ≥ 0 t/mm³ (steel: 210000 MPa, 0.3, 7.85e-9).",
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
    const vector =
      support.kind === "sliding"
        ? support.normal
        : support.kind === "pinned"
          ? support.axis.direction
          : undefined
    if (vector !== undefined && (!finiteVec(vector) || norm(vector) === 0)) {
      return badRequest(
        `Support ${i} has a zero or non-finite direction.`,
        "Pass the face normal or hole axis as a non-zero vector.",
      )
    }
  }
  const badFaces = (faces: readonly ElementFace[]) =>
    faces.length === 0 ||
    faces.some(
      ([e, f]) => !Number.isInteger(e) || e < 0 || e >= elementCount || !(f >= 1 && f <= 4),
    )
  for (const [i, load] of req.loads.entries()) {
    if (load.kind === "gravity") {
      if (!finiteVec(load.accel))
        return badRequest(
          `Load ${i} has a non-finite acceleration.`,
          "Pass mm/s², e.g. [0, 0, -9810].",
        )
      if (!(material.density > 0)) {
        return badRequest(
          "Gravity needs a material density above zero.",
          "Set the material density (tonne/mm³; steel 7.85e-9).",
        )
      }
      continue
    }
    if (badFaces(load.faces)) {
      return badRequest(
        `Load ${i} has no element faces or one out of range.`,
        "Resolve the load target to element faces of this mesh.",
      )
    }
    if (load.kind === "pressure" ? !Number.isFinite(load.value) : !finiteVec(load.total)) {
      return badRequest(`Load ${i} has a non-finite value.`, "Pass finite numbers in N or MPa.")
    }
    if (load.kind === "bearing") {
      if (
        !finiteVec(load.axis.direction) ||
        norm(load.axis.direction) === 0 ||
        norm(load.total) === 0
      ) {
        return badRequest(
          `Bearing load ${i} needs a non-zero force and hole axis.`,
          "Pass the hole axis and a force across it.",
        )
      }
      const axial = dot(load.total, unit(load.axis.direction))
      if (Math.abs(axial) > BEARING_AXIAL_TOLERANCE * norm(load.total)) {
        return badRequest(
          `Bearing load ${i} has a component of ${formatNumber(axial)} N along the hole axis; a bearing load acts across the hole only.`,
          "Give the bearing load a direction perpendicular to the hole axis, and apply the axial part as a separate force on a face.",
        )
      }
    }
  }
  return undefined
}

const loadProblemError = ({ kind, load }: LoadProblem): SolverError => {
  switch (kind) {
    case "degenerateRemote":
      return badRequest(
        `Remote load ${load} sits on faces whose nodes lie on one line, so it cannot carry a moment.`,
        "Apply the remote load to a face with area, not an edge.",
      )
    case "bearingFacesMissLoad":
      return badRequest(
        `Bearing load ${load} pushes towards a side of the hole that its faces do not cover, so contact pressure on them cannot carry it.`,
        "Select the whole hole (every face of the bore), or reverse the force if it points the wrong way.",
      )
  }
}

const describeFreeMotion = (motions: readonly FreeMotion[]): string =>
  motions
    .map((m) =>
      m.kind === "translation"
        ? `slide along ${formatVector(m.direction)}`
        : `rotate about the axis ${formatVector(m.direction)} through ${formatPoint(m.through ?? [0, 0, 0])}`,
    )
    .join("; ")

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

    const constraints = compileConstraints(req.mesh, req.supports)
    const free = freeRigidMotions(req.mesh, constraints)
    if (free.length > 0) {
      const bodies = new Set(free.map((m) => m.body)).size
      return yield* Effect.fail(
        solverError(
          "RigidBodyMotion",
          `The supports do not hold the part${bodies > 1 ? ` (${bodies} bodies)` : ""}: it can still ${describeFreeMotion(free)}.`,
          req.supports.length === 0
            ? "Add a support: fix a face, or pin a hole and support a second face."
            : "Add or change supports so these motions are blocked: for example fix a face, or add a sliding support whose normal points along the free direction.",
        ),
      )
    }

    const loads = compileLoads(req.mesh, req.loads, req.material.density)
    if ("problem" in loads) return yield* Effect.fail(loadProblemError(loads.problem))

    const reactionSets = exclusiveSets(req)
    const nodeCount = req.mesh.nodes.length / 3
    const elementCount = req.mesh.elements.length / 10
    const { ccx } = yield* Tools
    const available = ccx === null ? new Set<LinearSolver>() : yield* ccxSolvers(ccx)
    const solver = req.solver ?? chooseSolver(nodeCount, available)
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
          material: req.material,
          constraints,
          loads,
          reactionSets,
          solver: with_,
        })
        formatMs += performance.now() - formatStart
        return solveDeck({
          deck,
          workDir: req.workDir,
          nodeCount,
          elementCount,
          ...(req.threads === undefined ? {} : { threads: req.threads }),
          ...(req.timeoutMs === undefined ? {} : { timeoutMs: req.timeoutMs }),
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
    // ccx's RF is the internal force at a node; remove the loads that act on supported nodes.
    const reactions = reactionSets.map((nodes, i): Vec3 => {
      if (nodes.length === 0) return [0, 0, 0]
      let r: Vec3 = run.totals.get(reactionSetName(i)) ?? [NaN, NaN, NaN]
      for (const n of nodes) r = sub(r, loads.equivalentNodalForces.get(n) ?? [0, 0, 0])
      return r
    })
    const nodalReactions = new Map<number, Vec3>()
    for (const n of reactionSets.flat()) {
      const rf = run.nodeForces.get(n) ?? [NaN, NaN, NaN]
      nodalReactions.set(n, sub(rf, loads.equivalentNodalForces.get(n) ?? [0, 0, 0]))
    }
    if (
      reactions.some((r) => !finiteVec(r)) ||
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
      logTail: run.logTail,
      wallTimeMs: performance.now() - started,
      solver: ran,
      fallback,
      timings,
    }
  })
