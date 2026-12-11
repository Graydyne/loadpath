import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { FaceInfo } from "@loadpath/mesher-gmsh"
import { describe, expect, it } from "vitest"
import { allocator } from "../src/connectors/nodes.ts"
import { spiderEquations } from "../src/connectors/spider.ts"
import { compileConnectors } from "../src/connectors/table.ts"
import { type Connector, type SolveRequest, type Vec3, solveLinearStatic } from "../src/index.ts"
import {
  coord,
  elementFacesOf,
  equilibriumError,
  failureOf,
  meshPart,
  near,
  nodesOf,
  planeWithNormal,
  relativeError,
  runLive,
  workDir,
} from "./fixtures.ts"

/*
 * The connector core (assemblies spec 07) and the bolt (spec 08) on the split bar: two 50 mm
 * halves of a 10 × 10 mm steel bar, 0.1 mm apart. Springs, a rigid link and a bolt join them.
 */

const STEEL = { E: 210_000, nu: 0.3, density: 7.85e-9 }
const F = 10_000
const AREA = 100

const planeAt =
  (n: readonly [number, number, number], axis: 0 | 1 | 2, at: number) => (f: FaceInfo) =>
    planeWithNormal(n)(f) && near(f.centroid[axis], at, 1e-6)

const bar = await meshPart("split-bar-gap", 5)
const root = bar.face(planeAt([-1, 0, 0], 0, 0))
const rootGap = bar.face(planeAt([1, 0, 0], 0, 50))
const tipGap = bar.face(planeAt([-1, 0, 0], 0, 50.1))
const tipEnd = bar.face(planeAt([1, 0, 0], 0, 100.1))
const end = (face: FaceInfo) => ({ nodes: nodesOf(bar, face) })

const request = (connectors: readonly Connector[], pull: FaceInfo = tipEnd): SolveRequest => ({
  mesh: bar.mesh,
  materials: { all: STEEL },
  supports: [{ kind: "fixed", nodes: nodesOf(bar, root) }],
  loads: [{ kind: "faceForce", faces: elementFacesOf(bar, pull), total: [F, 0, 0] }],
  ties: [],
  connectors,
  contacts: [],
  workDir: workDir(),
})

const meanUx = (u: Float64Array, face: FaceInfo) => {
  const nodes = nodesOf(bar, face)
  return nodes.reduce((s, n) => s + (u[3 * n] ?? 0), 0) / nodes.length
}

const AXES: readonly [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const spring = (stiffness: {
  axial: number
  shear: number
  bending: number
  torsion: number
}): Connector => ({
  kind: "spring",
  from: end(rootGap),
  to: end(tipGap),
  centre: [50.05, 0, 0],
  axes: AXES,
  stiffness,
})

describe("a rigid spider", () => {
  it("reproduces a rigid translation and a small rotation exactly", () => {
    const nodes = nodesOf(bar, tipEnd)
    const ref = bar.mesh.nodes.length / 3
    const rot = ref + 1
    const at: Vec3 = [100.1, 0, 0]
    const equations = spiderEquations({ nodes, ref, rot, at }, bar.mesh)
    expect(equations).toHaveLength(3 * nodes.length)
    // u_R = t, θ = w: every face node moves t + w × r, and every equation then reads zero.
    const t: Vec3 = [0.3, -0.2, 0.1]
    const w: Vec3 = [1e-3, -2e-3, 5e-4]
    const u = (n: number, dof: number): number => {
      if (n === ref) return t[dof - 1] ?? NaN
      if (n === rot) return w[dof - 1] ?? NaN
      const r = coord(bar.mesh, n).map((x, k) => x - (at[k] ?? 0))
      const wr = [
        w[1] * (r[2] ?? 0) - w[2] * (r[1] ?? 0),
        w[2] * (r[0] ?? 0) - w[0] * (r[2] ?? 0),
        w[0] * (r[1] ?? 0) - w[1] * (r[0] ?? 0),
      ]
      return (t[dof - 1] ?? NaN) + (wr[dof - 1] ?? NaN)
    }
    for (const eq of equations) {
      const sum = eq.terms.reduce((s, term) => s + term.coef * u(term.node, term.dof), 0)
      expect(Math.abs(sum)).toBeLessThan(1e-12)
    }
  })

  it("numbers its plain nodes and elements after the mesh's", () => {
    const [compiled] = compileConnectors(
      [spring({ axial: 1, shear: 1, bending: 1, torsion: 1 })],
      bar.mesh,
      allocator(bar.mesh),
    )
    const out: string[] = []
    compiled?.part.model?.(out)
    const nodeCount = bar.mesh.nodes.length / 3
    const elementCount = bar.mesh.elements.length / 10
    expect(out[0]).toBe("*NODE, NSET=C1N")
    expect(out[1]?.startsWith(`${nodeCount + 1}, `)).toBe(true)
    expect(out).toContain(`${elementCount + 1}, ${nodeCount + 1}, ${nodeCount + 3}`)
    expect(out).toContain("*SPRING, ELSET=C1SU1, ORIENTATION=C1O")
  })
})

describe("a spring between the two halves", () => {
  it("adds F/k in series with the bar, PL/AE, and passes F through both ends", async () => {
    const k = 5_000
    const result = await runLive(
      solveLinearStatic(request([spring({ axial: k, shear: k, bending: 1e9, torsion: 1e9 })])),
    )
    const expected = F / k + (F * 100) / (AREA * STEEL.E)
    expect(relativeError(meanUx(result.displacement, tipEnd), expected)).toBeLessThan(0.01)
    const [forces] = result.connectors
    expect(relativeError(forces?.relative?.u[0] ?? NaN, F / k)).toBeLessThan(1e-4)
    // The spring pulls the tip half back and the root half forward, by F each.
    expect(relativeError(forces?.ends[1]?.force[0] ?? NaN, -F)).toBeLessThan(1e-3)
    expect(relativeError(forces?.ends[0]?.force[0] ?? NaN, F)).toBeLessThan(1e-3)
    expect(equilibriumError(bar, result)).toBeLessThan(1e-3)
  })

  it("is refused before ccx runs when it holds the tip half along its axis only", async () => {
    const failure = await failureOf(
      solveLinearStatic(request([spring({ axial: 5_000, shear: 0, bending: 0, torsion: 0 })])),
    )
    expect(failure.code).toBe("RigidBodyMotion")
  })
})

describe("a rigid link between the two gap faces", () => {
  it("bridges the gap: the bar stretches PL/AE, and the link passes F", async () => {
    const result = await runLive(
      solveLinearStatic(
        request([{ kind: "rigid", groups: [end(rootGap), end(tipGap)], centre: [50.05, 0, 0] }]),
      ),
    )
    expect(
      relativeError(meanUx(result.displacement, tipEnd), (F * 100) / (AREA * STEEL.E)),
    ).toBeLessThan(0.02)
    const [forces] = result.connectors
    expect(relativeError(forces?.ends[1]?.force[0] ?? NaN, -F)).toBeLessThan(1e-3)
  })
})

describe("a bolt from the tip's end face to the root half's gap face", () => {
  const bolt: Connector = {
    kind: "bolt",
    head: end(tipEnd),
    nut: end(rootGap),
    headAt: [100.1, 0, 0],
    nutAt: [50, 0, 0],
    diameter: 8,
    material: { E: 210_000, nu: 0.3 },
    preload: null,
  }

  it("carries the push on the tip half as tension, balanced at its two ends", async () => {
    const result = await runLive(solveLinearStatic(request([bolt], tipGap)))
    const [forces] = result.connectors
    const head = forces?.ends[0]
    const nut = forces?.ends[1]
    // Head pulled back along −X, the bolt's axis from head to nut: tension F.
    expect(relativeError(head?.force[0] ?? NaN, -F)).toBeLessThan(1e-3)
    expect(relativeError(nut?.force[0] ?? NaN, F)).toBeLessThan(1e-3)
    expect(Math.hypot(...(head?.moment ?? [NaN, 0, 0]))).toBeLessThan(1e-3 * F * 50)
    expect(equilibriumError(bar, result)).toBeLessThan(1e-3)
    // The two spiders follow the shank's ends: it stretches FL/EA between the head and the nut.
    const stretch = meanUx(result.displacement, tipEnd) - meanUx(result.displacement, rootGap)
    const shank = (F * 50.1) / (210_000 * Math.PI * 16)
    expect(relativeError(stretch, shank)).toBeLessThan(0.02)
  })

  it("carries a side load through its shank as shear and bending (its rotations are kept)", async () => {
    const side = 100
    const result = await runLive(
      solveLinearStatic({
        ...request([bolt]),
        loads: [{ kind: "faceForce", faces: elementFacesOf(bar, tipGap), total: [0, side, 0] }],
      }),
    )
    const [forces] = result.connectors
    const head = forces?.ends[0]
    expect(relativeError(head?.force[1] ?? NaN, -side)).toBeLessThan(1e-3)
    // About the shank's centre (75.05, 0, 0): the load at x = 50.1 and the head's force at 100.1.
    // The tip half balances: the head's moment about the centre (its force's arm included) is
    // minus the load's.
    const expected = -(50.1 - 75.05) * side
    expect(relativeError(head?.moment[2] ?? NaN, expected)).toBeLessThan(1e-3)
    expect(equilibriumError(bar, result)).toBeLessThan(1e-3)
    const tipY = nodesOf(bar, tipEnd).map((n) => result.displacement[3 * n + 1] ?? NaN)
    // A dropped rotation term lets the tip half swing freely (the spike's 1e9 mm); held, it is small.
    expect(Math.max(...tipY.map(Math.abs))).toBeLessThan(1)
  })

  it("is refused when its head sits on a face a support holds", async () => {
    const failure = await failureOf(
      solveLinearStatic(request([{ ...bolt, head: end(root), headAt: [0, 0, 0] }])),
    )
    expect(failure.code).toBe("BadRequest")
  })
})

describe("a preloaded bolt's deck (assemblies spec 09)", () => {
  // A bolt along no global axis, so the end's equations mix every direction.
  const skew: Vec3 = [0.3, -0.5, 0.812404]
  const length = Math.hypot(...skew)
  const preloaded: Connector = {
    kind: "bolt",
    head: end(tipEnd),
    nut: end(rootGap),
    headAt: [0, 0, 0],
    nutAt: skew,
    diameter: 8,
    material: { E: 210_000, nu: 0.3 },
    preload: 12_000,
  }

  it("tightens in a first step and holds the tightening, with FIXED, in every step after", () => {
    const { part } = compiled(preloaded)
    const first: string[] = []
    const hold: string[] = []
    part.twoStep?.first(first)
    part.twoStep?.hold(hold)
    expect(first[0]).toBe("*CLOAD")
    expect(first[1]).toMatch(/, 1, 1\.20000000000e\+4$/)
    expect(hold[0]).toBe("*BOUNDARY, FIXED")
    expect(hold[1]?.split(", ")[0]).toBe(first[1]?.split(", ")[0])
    // It is read at the end of both steps.
    expect(part.firstOutput).toBe(part.output)
    expect(compiled({ ...preloaded, preload: null }).part.twoStep).toBeUndefined()
  })

  it("never makes a knotted shank node the dependent term of an equation", () => {
    for (const c of [preloaded, { ...preloaded, preload: null }]) {
      const equations = compiled(c).part.equations ?? []
      // A node with a rotational term is a knot (equations.ts types it so).
      const knots = new Set(
        equations.flatMap((e) => e.terms.filter((t) => t.dof >= 4).map((t) => t.node)),
      )
      expect(knots.size).toBe(2)
      expect(equations.filter((e) => knots.has(e.terms[0].node))).toEqual([])
    }
  })

  it("keeps the head end rigid across the axis and free along it only through the pretension node", () => {
    const equations = compiled(preloaded).part.equations ?? []
    const knots = new Set(
      equations.flatMap((e) => e.terms.filter((t) => t.dof >= 4).map((t) => t.node)),
    )
    // The head end's three translation equations: the ones naming the pretension node or a knot's
    // translations, and its spider's reference node as the dependent.
    const withKnot = equations.filter(
      (e) => e.terms.some((t) => knots.has(t.node) && t.dof <= 3) && e.terms.length > 2,
    )
    const pretension = withKnot.flatMap((e) =>
      e.terms.filter((t) => !knots.has(t.node) && t !== e.terms[0] && t.dof === 1 && t.coef === -1),
    )
    expect(withKnot).toHaveLength(3)
    expect(pretension).toHaveLength(1)
    const a: Vec3 = [skew[0] / length, skew[1] / length, skew[2] / length]
    // Σ coef · u with the spider's reference node moved by `d` from the shank end, the pretension
    // node by `p`.
    const residual = (d: Vec3, p: number) =>
      withKnot.map((e) =>
        e.terms.reduce((s, t) => {
          if (t.dof > 3) return s
          const dof = t.dof - 1
          if (knots.has(t.node)) return s
          if (t === pretension[0]) return s + t.coef * p
          return s + t.coef * (d[dof] ?? 0)
        }, 0),
      )
    // Moving the head 0.01 mm along the axis is the pretension node's 0.01 mm, nothing else.
    for (const r of residual(scaleVec(a, 0.01), 0.01)) expect(Math.abs(r)).toBeLessThan(1e-12)
    // Any move across the axis is refused by some equation, whatever the pretension.
    const across: Vec3 = [a[1], -a[0], 0]
    expect(Math.max(...residual(across, 0).map(Math.abs))).toBeGreaterThan(0.1)
  })
})

const scaleVec = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]

const compiled = (c: Connector) => {
  const [only] = compileConnectors([c], bar.mesh, allocator(bar.mesh))
  if (only === undefined) throw new Error("one connector")
  return only
}

describe("the deck's equations", () => {
  const src = join(import.meta.dirname, "..", "src")
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)],
    )

  it("are written only by equations.ts, and knotted beam nodes made only by the shank", () => {
    const sources = files(src).map((f) => ({ f, text: readFileSync(f, "utf8") }))
    expect(
      sources.filter(({ f, text }) => text.includes('"*EQUATION"') && !f.endsWith("equations.ts")),
    ).toEqual([])
    expect(
      sources
        .filter(({ text }) => text.includes("node as KnottedBeamNode"))
        .map(({ f }) => f.slice(src.length + 1)),
    ).toEqual(["connectors/shank.ts"])
  })
})
