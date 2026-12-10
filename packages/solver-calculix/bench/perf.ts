/**
 * End-to-end performance benchmark: import + mesh (Gmsh) + solve (CalculiX) + read, per stage.
 *
 *   node packages/solver-calculix/bench/perf.ts [--parts hook,l-bracket] [--targets 50000,100000,200000]
 *        [--solver spooles|iterative-scaling] [--threads N]
 *
 * Without --solver the solver is chosen automatically by problem size (the production default).
 * Mesh sizes are calibrated per part so element counts land near each target.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import {
  importGeometry,
  mesh,
  type FaceInfo,
  type GeometryIndexRaw,
  type VolumeMesh,
} from "@loadpath/mesher-gmsh"
import { LINEAR_SOLVERS } from "@loadpath/contracts"
import { Cause, Effect, Exit, Option, Schema } from "effect"
import {
  resultBalance,
  solveLinearStatic,
  type LinearSolver,
  type Load,
  type Support,
  type Vec3,
} from "../src/index.ts"
import { type ToolServices, ToolsLive } from "@loadpath/tools"

const isLinearSolver = Schema.is(Schema.Literals(LINEAR_SOLVERS))
const linearSolver = (name: string): LinearSolver => {
  if (!isLinearSolver(name)) throw new Error(`--solver must be one of ${LINEAR_SOLVERS.join(", ")}`)
  return name
}

const { values } = parseArgs({
  options: {
    parts: { type: "string", default: "hook,l-bracket" },
    targets: { type: "string", default: "50000,100000,200000" },
    solver: { type: "string" },
    threads: { type: "string" },
    keep: { type: "boolean", default: false },
  },
})

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
const PLA = { E: 3500, nu: 0.36, density: 1.24e-9 }
const ALUMINIUM = { E: 69_000, nu: 0.33, density: 2.7e-9 }

interface Setup {
  readonly material: { E: number; nu: number; density: number }
  readonly supports: Support[]
  readonly ties: []
  loads: Load[]
}

const isPlane = (f: FaceInfo, n: Vec3) =>
  f.kind === "plane" && f.normal.every((c, i) => Math.abs(c - (n[i] ?? 0)) < 1e-6)
type CylinderFace = Extract<FaceInfo, { readonly kind: "cylinder" }>

function only<F extends FaceInfo>(index: GeometryIndexRaw, match: (f: FaceInfo) => f is F): F
function only(index: GeometryIndexRaw, match: (f: FaceInfo) => boolean): FaceInfo
function only(index: GeometryIndexRaw, match: (f: FaceInfo) => boolean): FaceInfo {
  const found = index.faces.filter(match)
  if (found.length !== 1 || found[0] === undefined)
    throw new Error(`expected one face, found ${found.length}`)
  return found[0]
}

const SETUPS: Record<string, (index: GeometryIndexRaw, m: VolumeMesh) => Setup> = {
  // Wall hook in PLA: back face screwed to the wall, 50 N on the arm, self-weight.
  hook: (index, m) => {
    const back = only(index, (f) => isPlane(f, [0, -1, 0]) && Math.abs(f.centroid[1]) < 1e-6)
    const arm = only(index, (f) => isPlane(f, [0, 0, 1]) && Math.abs(f.centroid[2] - 6) < 1e-6)
    return {
      material: PLA,
      supports: [{ kind: "fixed", nodes: [...(m.faceNodeSets[back.id] ?? [])] }],
      ties: [],
      contacts: [],
      loads: [
        { kind: "faceForce", faces: [...(m.faceElementFaces[arm.id] ?? [])], total: [0, 0, -50] },
        { kind: "gravity", accel: [0, 0, -9810] },
      ],
    }
  },
  // Aluminium L bracket: bolted at both mount holes, 1 kN pin load down on the tab hole.
  "l-bracket": (index, m) => {
    const mounts = index.faces.filter((f) => f.kind === "cylinder" && f.radius === 3.25)
    const tab = only(index, (f): f is CylinderFace => f.kind === "cylinder" && f.radius === 4)
    return {
      material: ALUMINIUM,
      supports: mounts.map((f) => ({
        kind: "fixed" as const,
        nodes: [...(m.faceNodeSets[f.id] ?? [])],
      })),
      ties: [],
      contacts: [],
      loads: [
        {
          kind: "bearing",
          faces: [...(m.faceElementFaces[tab.id] ?? [])],
          total: [0, 0, -1000],
          axis: tab.axis,
        },
      ],
    }
  },
}

const run = <A, E>(effect: Effect.Effect<A, E, ToolServices>) =>
  Effect.runPromise(Effect.provide(effect, ToolsLive))

const meshAt = async (stepPath: string, dir: string, globalSize: number) => {
  const t0 = performance.now()
  const { index } = await run(importGeometry(stepPath, dir))
  const result = await run(mesh({ stepPath, workDir: dir, globalSize, refinements: [], order: 2 }))
  return { index, ...result, ms: performance.now() - t0 }
}

const rows: string[][] = []
const header = [
  "part",
  "elements",
  "nodes",
  "solver",
  "gmsh s",
  "prepare s",
  "deck s",
  "ccx s",
  "read s",
  "post s",
  "total s",
  "max VM MPa",
  "equilibrium",
]
const s = (ms: number) => (ms / 1000).toFixed(1)

for (const part of (values.parts ?? "").split(",")) {
  const setup = SETUPS[part]
  if (setup === undefined) throw new Error(`unknown part ${part}`)
  const stepPath = join(EXAMPLES, `${part}.step`)
  // Calibrate on two coarse meshes: fit count = c · size^-k in log space, then aim at each target.
  const probeDir = mkdtempSync(join(tmpdir(), "loadpath-perf-"))
  const sizes = [3, 1.5]
  const counts: number[] = []
  for (const size of sizes) counts.push((await meshAt(stepPath, probeDir, size)).quality.elements)
  rmSync(probeDir, { recursive: true, force: true })
  const k = Math.log((counts[1] ?? 1) / (counts[0] ?? 1)) / Math.log(2)
  for (const target of (values.targets ?? "").split(",").map(Number)) {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-perf-"))
    const size = 1.5 * ((counts[1] ?? 1) / target) ** (1 / k)
    const meshed = await meshAt(stepPath, dir, size)
    const { material, supports, loads } = setup(meshed.index, meshed.mesh)
    const exit = await Effect.runPromiseExit(
      Effect.provide(
        solveLinearStatic({
          mesh: meshed.mesh,
          materials: { all: material },
          ties: [],
          contacts: [],
          connectors: [],
          supports,
          loads,
          workDir: dir,
          ...(values.solver === undefined ? {} : { solver: linearSolver(values.solver) }),
          ...(values.threads === undefined ? {} : { threads: Number(values.threads) }),
        }),
        ToolsLive,
      ),
    )
    if (Exit.isFailure(exit)) {
      // A failed solve is a result too (a timeout is the answer at this size): record it.
      const error = Cause.findErrorOption(exit.cause)
      const code = Option.isSome(error) ? error.value.code : "defect"
      const blank = Array.from({ length: header.length - 6 }, () => "–")
      rows.push([
        part,
        String(meshed.quality.elements),
        String(meshed.quality.nodes),
        code,
        s(meshed.ms),
        ...blank,
        "–",
      ])
      process.stderr.write(`failed ${part} ${meshed.quality.elements}: ${code}\n`)
      if (values.keep !== true) rmSync(dir, { recursive: true, force: true })
      continue
    }
    const result = exit.value
    const residual = resultBalance(meshed.mesh.nodes, result)
    const equilibrium = Math.max(residual.force, residual.moment)
    const t = result.timings
    rows.push([
      part,
      String(meshed.quality.elements),
      String(meshed.quality.nodes),
      result.solver,
      s(meshed.ms),
      s(t.prepareMs),
      s(t.deckWriteMs),
      s(t.ccxMs),
      s(t.readMs),
      s(t.postMs),
      s(meshed.ms + result.wallTimeMs),
      result.vonMises.reduce((m, v) => Math.max(m, v), 0).toFixed(3),
      equilibrium.toExponential(1),
    ])
    process.stderr.write(`done ${part} ${meshed.quality.elements} in ${dir}\n`)
    if (values.keep !== true) rmSync(dir, { recursive: true, force: true })
  }
}

const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
const line = (cells: string[]) =>
  `| ${cells.map((c, i) => c.padStart(widths[i] ?? 0)).join(" | ")} |`
process.stdout.write(
  [line(header), `|${widths.map((w) => "-".repeat(w + 2)).join("|")}|`, ...rows.map(line)].join(
    "\n",
  ) + "\n",
)
