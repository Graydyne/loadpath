import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type LinearSolver, ccxSolvers, chooseSolver, runCcx } from "@loadpath/solver-calculix"
import { ProcessLayer, resolveTools } from "@loadpath/tools"
import { Effect } from "effect"
import { type BracketModel, LOAD_CASES, type LoadCaseKey, type Vec3 } from "./simjeb-data.ts"

/*
 * CalculiX on OptiStruct's own SimJEB mesh, the same supports and loads: with its four-node
 * tetrahedra (C3D4) it must reproduce OptiStruct, which proves the boundary conditions are read
 * right; with the same mesh upgraded to ten-node tetrahedra (C3D10, straight-edged midside
 * nodes) it is the converged reference Loadpath is judged against. Linear tetrahedra are too
 * stiff in bending, so OptiStruct's published field is not.
 *
 * Bolt holes: OptiStruct's RBE2 spiders hang off fixed nodes, so their dependent nodes are fixed.
 * Pin holes: an RBE3 adds no stiffness, it only spreads the reference node's force and moment
 * over its dependent nodes; applying that spread as nodal forces is the same load.
 */

export type ElementOrder = "C3D4" | "C3D10"

export interface ReferenceCase {
  /** Peak displacement magnitude over OptiStruct's nodes. */
  readonly peakDisplacement: number
  /** Nodal von Mises stress (extrapolated, averaged) by GRID id. */
  readonly vonMises: ReadonlyMap<number, number>
}

export type ReferenceRun =
  | {
      readonly ok: true
      readonly cases: Readonly<Record<LoadCaseKey, ReferenceCase>>
      readonly seconds: number
    }
  | { readonly ok: false; readonly failure: string; readonly seconds: number }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

const NOWHERE: Vec3 = [NaN, NaN, NaN]

/** One value per load case, in a typed record. */
const byCase = <T>(f: (key: LoadCaseKey, index: number) => T): Record<LoadCaseKey, T> => ({
  ver: f("ver", 0),
  hor: f("hor", 1),
  dia: f("dia", 2),
  tor: f("tor", 3),
})

const solve3 = (m: readonly number[], v: Vec3): Vec3 => {
  const [a, b, c, d, e, f, g, h, i] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  const inv = [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ].map((x) => x / det)
  const at = (k: number) => inv[k] ?? NaN
  return [
    at(0) * v[0] + at(1) * v[1] + at(2) * v[2],
    at(3) * v[0] + at(4) * v[1] + at(5) * v[2],
    at(6) * v[0] + at(7) * v[1] + at(8) * v[2],
  ]
}

/**
 * The nodal forces an RBE3 with equal weights (translations only) puts on its dependent nodes for
 * `force` and `moment` at `ref`: an equal share of the force plus the least-squares spread of the
 * moment about the nodes' centroid. They sum to `force` and their moment about `ref` is `moment`.
 */
export const rbe3Forces = (
  points: readonly Vec3[],
  ref: Vec3,
  force: Vec3,
  moment: Vec3,
): Vec3[] => {
  const n = points.length
  const c: Vec3 = [
    points.reduce((s, p) => s + p[0], 0) / n,
    points.reduce((s, p) => s + p[1], 0) / n,
    points.reduce((s, p) => s + p[2], 0) / n,
  ]
  const arm = cross(sub(ref, c), force)
  const mc: Vec3 = [moment[0] + arm[0], moment[1] + arm[1], moment[2] + arm[2]]
  const k = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const p of points) {
    const r = sub(p, c)
    const rr = r[0] * r[0] + r[1] * r[1] + r[2] * r[2]
    for (const [i, ri] of r.entries()) {
      for (const [j, rj] of r.entries())
        k[3 * i + j] = (k[3 * i + j] ?? 0) + (i === j ? rr : 0) - ri * rj
    }
  }
  const theta = solve3(k, mc)
  return points.map((p) => {
    const t = cross(theta, sub(p, c))
    return [force[0] / n + t[0], force[1] / n + t[1], force[2] / n + t[2]]
  })
}

/** Midside node ids for C3D10, numbered after the last GRID id, keyed by the sorted corner pair. */
const midsides = (model: BracketModel) => {
  const coords = new Map(model.grid)
  const edge = new Map<string, number>()
  // No argument spreading over the mesh: a bracket has more nodes than a call takes arguments.
  let next = 1
  for (const id of model.grid.keys()) next = Math.max(next, id + 1)
  const elements: number[][] = []
  const pairs = [
    [0, 1],
    [1, 2],
    [2, 0],
    [0, 3],
    [1, 3],
    [2, 3],
  ] as const
  for (let e = 0; e < model.tets.length; e += 4) {
    const corners = Array.from(model.tets.subarray(e, e + 4))
    const mids = pairs.map(([i, j]) => {
      const a = corners[i] ?? 0
      const b = corners[j] ?? 0
      const key = a < b ? `${a},${b}` : `${b},${a}`
      let id = edge.get(key)
      if (id === undefined) {
        id = next++
        const pa = model.grid.get(a) ?? NOWHERE
        const pb = model.grid.get(b) ?? NOWHERE
        coords.set(id, [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2])
        edge.set(key, id)
      }
      return id
    })
    elements.push([...corners, ...mids])
  }
  /** `set` plus the midside nodes on edges with both corners in it. */
  const close = (set: readonly number[]) => {
    const inSet = new Set(set)
    const out = [...set]
    for (const [key, id] of edge) {
      const [a, b] = key.split(",").map(Number)
      if (inSet.has(a ?? -1) && inSet.has(b ?? -1)) out.push(id)
    }
    return out
  }
  return { coords, elements, close }
}

const num = (x: number) => (Number.isInteger(x) ? `${x}.` : x.toPrecision(12))

/** A CalculiX deck with one static step per load case, in LOAD_CASES order. */
export const referenceDeck = (
  model: BracketModel,
  order: ElementOrder,
  /** The *STATIC solver keyword (null: CalculiX's default). */
  solver: string | null,
): string => {
  const corners = [...new Set(model.tets)].toSorted((a, b) => a - b)
  const linear = {
    coords: model.grid,
    elements: Array.from({ length: model.tets.length / 4 }, (_, e) =>
      Array.from(model.tets.subarray(4 * e, 4 * e + 4)),
    ),
    close: (set: readonly number[]) => [...set],
  }
  const mesh = order === "C3D10" ? midsides(model) : linear
  const cornerSet = new Set(corners)
  // GRID also holds the spiders' own nodes, which no element uses: leave them out.
  const used = [...mesh.coords.keys()].filter((id) => cornerSet.has(id) || !model.grid.has(id))
  const fixed = mesh.close(model.bolts.flatMap((b) => b.ids))
  const pin = mesh.close(model.pin.ids)
  const pinPoints = pin.map((id) => mesh.coords.get(id) ?? NOWHERE)
  const lines = ["*NODE, NSET=NALL"]
  for (const id of used) {
    const p = mesh.coords.get(id) ?? NOWHERE
    lines.push(`${id},${num(p[0])},${num(p[1])},${num(p[2])}`)
  }
  lines.push(`*NSET, NSET=CORNERS`)
  for (const id of corners) lines.push(String(id))
  lines.push(`*ELEMENT, TYPE=${order}, ELSET=EALL`)
  mesh.elements.forEach((nodes, e) => lines.push(`${e + 1},${nodes.join(",")}`))
  lines.push("*NSET, NSET=FIXED")
  for (const id of fixed) lines.push(String(id))
  lines.push(
    "*MATERIAL, NAME=SIMJEB",
    "*ELASTIC",
    `${num(model.material.E)},${num(model.material.nu)}`,
    "*SOLID SECTION, ELSET=EALL, MATERIAL=SIMJEB",
    "*BOUNDARY",
    "FIXED,1,3",
  )
  for (const { key } of LOAD_CASES) {
    const { force, moment } = model.loads[key]
    const forces = rbe3Forces(pinPoints, model.pin.centre, force, moment)
    lines.push("*STEP", solver === null ? "*STATIC" : `*STATIC, SOLVER=${solver}`, "*CLOAD, OP=NEW")
    pin.forEach((id, i) => {
      const f = forces[i] ?? [0, 0, 0]
      for (let d = 0; d < 3; d++) if (f[d] !== 0) lines.push(`${id},${d + 1},${num(f[d] ?? 0)}`)
    })
    lines.push("*NODE FILE, NSET=CORNERS", "U", "*EL FILE, NSET=CORNERS", "S", "*END STEP")
  }
  return `${lines.join("\n")}\n`
}

const vonMises = (s: readonly number[]): number => {
  const [xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0] = s
  return Math.sqrt(
    0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + zx * zx),
  )
}

/** Per step, the DISP and STRESS node blocks of an ASCII .frd file. */
export const parseFrd = (
  text: string,
): { disp: Map<number, number[]>; stress: Map<number, number[]> }[] => {
  const steps: { disp: Map<number, number[]>; stress: Map<number, number[]> }[] = []
  let block: Map<number, number[]> | null = null
  for (const line of text.split("\n")) {
    if (line.startsWith(" -4")) {
      const name = line.slice(5, 13).trim()
      if (name === "DISP") steps.push({ disp: new Map(), stress: new Map() })
      const step = steps.at(-1)
      block =
        step === undefined
          ? null
          : name === "DISP"
            ? step.disp
            : name === "STRESS"
              ? step.stress
              : null
    } else if (line.startsWith(" -3")) {
      block = null
    } else if (block !== null && line.startsWith(" -1")) {
      const id = Number(line.slice(3, 13))
      const values: number[] = []
      for (let k = 13; k + 12 <= line.length; k += 12) values.push(Number(line.slice(k, k + 12)))
      block.set(id, values)
    }
  }
  return steps
}

/** Bump when the deck or the results change, so cached references are recomputed. */
const REFERENCE_VERSION = 1

interface CachedRun {
  readonly version: number
  readonly seconds: number
  readonly cases: Record<
    LoadCaseKey,
    { peakDisplacement: number; ids: number[]; vonMises: number[] }
  >
}

const KEYWORD: Record<LinearSolver, string> = {
  pastix: "PASTIX",
  spooles: "SPOOLES",
  "iterative-scaling": "ITERATIVE SCALING",
}

/** Nodes in the reference model: OptiStruct's corners, plus one per edge for C3D10. */
export const referenceNodeCount = (model: BracketModel, order: ElementOrder): number => {
  const corners = new Set(model.tets).size
  if (order === "C3D4") return corners
  const edges = new Set<number>()
  const pairs = [0, 1, 1, 2, 2, 0, 0, 3, 1, 3, 2, 3]
  for (let e = 0; e < model.tets.length; e += 4) {
    for (let k = 0; k < 12; k += 2) {
      const a = model.tets[e + (pairs[k] ?? 0)] ?? 0
      const b = model.tets[e + (pairs[k + 1] ?? 0)] ?? 0
      edges.add(a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a)
    }
  }
  return corners + edges.size
}

let linked: Promise<ReadonlySet<LinearSolver>> | null = null

/**
 * The product's direct solver for a model this size (PaStiX, then SPOOLES, each while its memory
 * estimate fits), or null when only the iterative solver would: on OptiStruct's finest meshes that
 * takes days, so such a reference is reported as too large for the machine instead.
 */
const directSolver = async (nodeCount: number): Promise<string | null> => {
  linked ??= (async () => {
    const ccx = resolveTools().ccx
    return ccx === null
      ? new Set<LinearSolver>()
      : Effect.runPromise(ccxSolvers(ccx).pipe(Effect.provide(ProcessLayer)))
  })()
  const choice = chooseSolver(nodeCount, await linked)
  return choice === "iterative-scaling" ? null : KEYWORD[choice]
}

/**
 * Read the four load cases on OptiStruct's mesh from `dir`'s cache, or solve them when `compute`
 * (otherwise a missing cache is a failure: `bench:simjeb --part references` fills it).
 */
export const referenceRun = async (
  model: BracketModel,
  order: ElementOrder,
  dir: string,
  { threads, compute }: { readonly threads: number; readonly compute: boolean },
): Promise<ReferenceRun> => {
  const cachePath = join(dir, `reference-${order}.json`)
  if (existsSync(cachePath)) {
    const cached = JSON.parse(await readFile(cachePath, "utf8")) as CachedRun
    if (cached.version === REFERENCE_VERSION) {
      const cases = byCase((key): ReferenceCase => {
        const c = cached.cases[key]
        return {
          peakDisplacement: c.peakDisplacement,
          vonMises: new Map(c.ids.map((id, i) => [id, c.vonMises[i] ?? NaN])),
        }
      })
      return { ok: true, cases, seconds: cached.seconds }
    }
  }
  if (!compute) {
    return {
      ok: false,
      failure: `${order} not solved yet (bench:simjeb --part references)`,
      seconds: 0,
    }
  }
  const started = performance.now()
  const work = join(dir, `ccx-${order}`)
  await rm(work, { recursive: true, force: true })
  await mkdir(work, { recursive: true })
  const nodes = referenceNodeCount(model, order)
  const solver = await directSolver(nodes)
  if (solver === null) {
    await rm(work, { recursive: true, force: true })
    return {
      ok: false,
      failure: `too large for a direct solve on this machine (${order}, ${nodes} nodes)`,
      seconds: 0,
    }
  }
  await writeFile(join(work, "job.inp"), referenceDeck(model, order, solver))
  const run = await runCcx(work, "job", { threads, timeoutMs: 60 * 60_000 })
  const seconds = (performance.now() - started) / 1000
  if (!run.ok) return { ok: false, failure: `CalculiX ${order}: ${run.reason}`, seconds }
  const steps = parseFrd(await readFile(join(work, "job.frd"), "latin1"))
  if (steps.length !== LOAD_CASES.length) {
    return {
      ok: false,
      failure: `CalculiX ${order}: ${steps.length} result steps, expected 4`,
      seconds,
    }
  }
  const cached: CachedRun = {
    version: REFERENCE_VERSION,
    seconds,
    cases: byCase((_, i) => {
      const step = steps[i] ?? {
        disp: new Map<number, number[]>(),
        stress: new Map<number, number[]>(),
      }
      let peak = 0
      for (const u of step.disp.values())
        peak = Math.max(peak, Math.hypot(u[0] ?? 0, u[1] ?? 0, u[2] ?? 0))
      const ids = [...step.stress.keys()]
      return {
        peakDisplacement: peak,
        ids,
        vonMises: ids.map((id) => vonMises(step.stress.get(id) ?? [])),
      }
    }),
  }
  await writeFile(cachePath, JSON.stringify(cached))
  await rm(work, { recursive: true, force: true })
  return referenceRun(model, order, dir, { threads, compute: false })
}

/** For each node in `nodes`, the other nodes it shares a tetrahedron with (4 ids per element). */
export const neighbourNodes = (
  tets: Int32Array,
  nodes: ReadonlySet<number>,
): Map<number, number[]> => {
  const near = new Map<number, Set<number>>()
  for (let e = 0; e < tets.length; e += 4) {
    const element = tets.subarray(e, e + 4)
    for (const n of element) {
      if (!nodes.has(n)) continue
      const set = near.get(n) ?? new Set<number>()
      for (const m of element) if (m !== n) set.add(m)
      near.set(n, set)
    }
  }
  return new Map([...near].map(([n, set]) => [n, [...set]]))
}

/**
 * The nodes where the reference's von Mises follows its neighbours' (within `tolerance` of their
 * median). OptiStruct's linear mesh facets curved fillets; ten-node elements with straight edges
 * on those facets put stress spikes at the facet kinks, which no smooth-surface model can match,
 * so stress is compared only where the reference field is locally smooth.
 */
export const smoothNodes = (
  nodes: readonly number[],
  stress: ReadonlyMap<number, number>,
  neighbours: ReadonlyMap<number, readonly number[]>,
  tolerance: number,
): number[] =>
  nodes.filter((n) => {
    const own = stress.get(n)
    const around = (neighbours.get(n) ?? [])
      .map((m) => stress.get(m))
      .filter((v): v is number => v !== undefined)
      .toSorted((a, b) => a - b)
    if (own === undefined || around.length === 0) return false
    const median = around[Math.floor(around.length / 2)] ?? NaN
    return Math.abs(own - median) <= tolerance * median
  })
