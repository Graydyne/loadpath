import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { PointProbe } from "@loadpath/server"
import { runCcx } from "@loadpath/solver-calculix"
import { type CrossCheckSpec, type Surface, TOLERANCE, type Vec3 } from "./cases.ts"
import { BENCH_AUTHOR, type RunContext, finalDeck, relativeError } from "./run.ts"

/*
 * Tier 3 cross-check. Loadpath writes its own CalculiX deck (constraints compiled to *BOUNDARY and
 * *EQUATION, face loads integrated into *CLOAD). Here the same mesh is solved again from an
 * independent deck that uses CalculiX's native keywords instead (*BOUNDARY on planes, *DLOAD
 * pressure on element faces, *DLOAD GRAV), read back with a separate .frd parser, and compared
 * with what results.probe and results.summary report. It guards the product's mapping layer: load
 * integration, constraint compilation, result reading and probe interpolation.
 */

export interface CrossCheckQuantity {
  readonly quantity: string
  readonly loadpath: number
  readonly calculix: number
  readonly error: number
  readonly pass: boolean
}

export interface CrossCheckResult {
  readonly failure: string | null
  readonly tolerance: number
  readonly quantities: readonly CrossCheckQuantity[]
  readonly pass: boolean
}

interface DeckMesh {
  readonly nodes: Map<number, Vec3>
  readonly elements: Map<number, readonly number[]>
}

/** The *NODE and *ELEMENT blocks of a deck; nothing else of Loadpath's deck is reused. */
export const parseDeckMesh = (text: string): DeckMesh => {
  const nodes = new Map<number, Vec3>()
  const elements = new Map<number, readonly number[]>()
  let block: "node" | "element" | null = null
  for (const line of text.split("\n")) {
    if (line.startsWith("*")) {
      const keyword = line.toUpperCase()
      block =
        keyword.startsWith("*NODE,") || keyword === "*NODE"
          ? "node"
          : keyword.startsWith("*ELEMENT")
            ? "element"
            : null
      continue
    }
    if (block === null || line.trim() === "") continue
    const fields = line.split(",").map((f) => Number(f.trim()))
    const [id, ...rest] = fields
    if (id === undefined) continue
    if (block === "node") nodes.set(id, [rest[0] ?? NaN, rest[1] ?? NaN, rest[2] ?? NaN])
    else elements.set(id, rest)
  }
  return { nodes, elements }
}

/** C3D10 faces by corner nodes (1-based local numbers), CalculiX manual §6.2.6. */
const TET_FACES: readonly (readonly [number, number, number])[] = [
  [1, 2, 3],
  [1, 4, 2],
  [2, 4, 3],
  [3, 4, 1],
]

const AXIS = { x: 0, y: 1, z: 2 } as const

const onSurface = (surface: Surface, p: Vec3, tol: number): boolean => {
  if ("plane" in surface) return Math.abs(p[AXIS[surface.plane.axis]] - surface.plane.value) <= tol
  if ("sphere" in surface) {
    const c = surface.sphere.centre
    return (
      Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - surface.sphere.radius) <= tol
    )
  }
  const { origin: o, direction, radius } = surface.cylinder
  const n = Math.hypot(...direction)
  const a: Vec3 = [direction[0] / n, direction[1] / n, direction[2] / n]
  const d: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]]
  const along = d[0] * a[0] + d[1] * a[1] + d[2] * a[2]
  const rho = Math.hypot(d[0] - along * a[0], d[1] - along * a[1], d[2] - along * a[2])
  return Math.abs(rho - radius) <= tol
}

const num = (x: number) => x.toExponential(11)

/** The independent deck: same mesh, CalculiX-native supports and loads. */
export const independentDeck = (mesh: DeckMesh, spec: CrossCheckSpec): string => {
  const TOL = 1e-4
  const out = ["*HEADING", "Loadpath benchmark tier 3 cross-check", "*NODE, NSET=NALL"]
  for (const [id, p] of mesh.nodes) out.push(`${id}, ${num(p[0])}, ${num(p[1])}, ${num(p[2])}`)
  out.push("*ELEMENT, TYPE=C3D10, ELSET=EALL")
  for (const [id, n] of mesh.elements) out.push(`${id}, ${n.join(", ")}`)
  const { E, nu, density } = spec.material
  out.push("*MATERIAL, NAME=STEEL", "*ELASTIC", `${num(E)}, ${num(nu)}`, "*DENSITY", num(density))
  out.push("*SOLID SECTION, ELSET=EALL, MATERIAL=STEEL", "*BOUNDARY")
  for (const { plane, dofs } of spec.boundaries) {
    for (const [id, p] of mesh.nodes) {
      if (!onSurface({ plane }, p, TOL)) continue
      for (const dof of dofs) out.push(`${id}, ${dof}, ${dof}, 0`)
    }
  }
  out.push("*STEP", "*STATIC")
  for (const load of spec.loads) {
    if ("gravity" in load) {
      const n = Math.hypot(...load.direction)
      const [dx, dy, dz] = load.direction.map((c) => c / n)
      out.push("*DLOAD", `EALL, GRAV, ${num(load.gravity)}, ${dx}, ${dy}, ${dz}`)
      continue
    }
    out.push("*DLOAD")
    for (const [id, n] of mesh.elements) {
      TET_FACES.forEach((corners, k) => {
        const loaded = corners.every((c) => {
          const p = mesh.nodes.get(n[c - 1] ?? -1)
          return p !== undefined && onSurface(load.on, p, TOL * 10)
        })
        if (loaded) out.push(`${id}, P${k + 1}, ${num(load.pressure)}`)
      })
    }
  }
  out.push("*NODE FILE", "U", "*END STEP", "")
  return out.join("\n")
}

/** Nodal displacements from a .frd file (fixed-width records of the DISP block). */
export const parseFrdDisplacements = (text: string): Map<number, Vec3> => {
  const out = new Map<number, Vec3>()
  let inDisp = false
  for (const line of text.split("\n")) {
    if (line.startsWith(" -4")) {
      inDisp = line.slice(3).trim().startsWith("DISP")
      continue
    }
    if (!inDisp) continue
    if (line.startsWith(" -3")) break
    if (!line.startsWith(" -1")) continue
    const id = Number(line.slice(3, 13))
    const value = (k: number) => Number(line.slice(13 + 12 * k, 25 + 12 * k))
    out.set(id, [value(0), value(1), value(2)])
  }
  return out
}

const nearestNode = (mesh: DeckMesh, at: Vec3): { id: number; at: Vec3 } => {
  let best = { id: -1, at: at, d: Infinity }
  for (const [id, p] of mesh.nodes) {
    const d = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2])
    if (d < best.d) best = { id, at: p, d }
  }
  return { id: best.id, at: best.at }
}

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v)
  return [v[0] / n, v[1] / n, v[2] / n]
}

/**
 * Solve the final mesh of `context` with the independent deck and compare: the displacement
 * component at the mesh node nearest each of the spec's points, and the peak displacement.
 */
export const crossCheck = async (
  context: RunContext,
  spec: CrossCheckSpec,
): Promise<CrossCheckResult> => {
  const tolerance = TOLERANCE.crossCheck
  const failed = (failure: string): CrossCheckResult => ({
    failure,
    tolerance,
    quantities: [],
    pass: false,
  })
  if (context.summary === null || context.summary.status === "refused") {
    return failed("Loadpath returned no result to compare")
  }
  const deckPath = finalDeck(context.scratchDir)
  if (deckPath === null) return failed("Loadpath's run left no CalculiX deck")
  const mesh = parseDeckMesh(await readFile(deckPath, "utf8"))
  const dir = join(context.scratchDir, "crosscheck")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "job.inp"), independentDeck(mesh, spec))
  const solved = await runCcx(dir, "job", { threads: 2 })
  if (!solved.ok) return failed(solved.reason)
  const disp = parseFrdDisplacements(await readFile(join(dir, "job.frd"), "utf8"))

  const quantities: CrossCheckQuantity[] = []
  const compare = (quantity: string, loadpath: number, calculix: number) => {
    const error = relativeError(loadpath, calculix)
    quantities.push({ quantity, loadpath, calculix, error, pass: Math.abs(error) <= tolerance })
  }
  for (const point of spec.points) {
    const node = nearestNode(mesh, point.at)
    const probed = await context.session.execute(
      { cmd: "results.probe", at: [...node.at] },
      BENCH_AUTHOR,
    )
    const ccx = disp.get(node.id)
    if (!probed.ok || ccx === undefined) return failed(`no value at node ${node.id}`)
    const d = unit(point.direction)
    const component = (u: readonly number[]) =>
      d[0] * (u[0] ?? 0) + d[1] * (u[1] ?? 0) + d[2] * (u[2] ?? 0)
    compare(
      `${point.quantity} at node ${node.id}`,
      component((probed.value as PointProbe).displacement),
      component(ccx),
    )
  }
  let peak = 0
  for (const u of disp.values()) peak = Math.max(peak, Math.hypot(...u))
  const reported = context.summary.peaks.displacement.value
  if (reported === null) return failed("results.summary reported no peak displacement")
  compare("peak displacement magnitude", reported, peak)
  return { failure: null, tolerance, quantities, pass: quantities.every((q) => q.pass) }
}
