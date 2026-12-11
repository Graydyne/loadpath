/**
 * Verification against closed-form solutions, with real Gmsh meshes and real CalculiX runs.
 * These are the slower tests of the package (a few seconds each).
 *
 * Units: mm, N, MPa. Steel: E = 210 000 MPa, ν = 0.3.
 */
import { describe, expect, it } from "vitest"
import {
  ccxSolvers,
  solveLinearStatic,
  type LinearSolver,
  type SolveResult,
  type Vec3,
} from "../src/index.ts"
import { resolveTools } from "@loadpath/tools"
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
  type Part,
  cylinderOf,
  runLive,
} from "./fixtures.ts"

const steel = { E: 210_000, nu: 0.3, density: 7.85e-9 }
const G = steel.E / (2 * (1 + steel.nu))

const report = (solver: LinearSolver, name: string, computed: number, reference: number) =>
  process.stdout.write(
    `[verification ${solver}] ${name}: computed ${computed.toPrecision(6)}, reference ${reference.toPrecision(6)}, error ${(100 * relativeError(computed, reference)).toFixed(2)}%\n`,
  )

const component = (field: Float64Array, width: number, node: number, k: number) =>
  field[width * node + k] ?? NaN

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length

// Every solver chooseSolver can pick must pass: PaStiX when this ccx has it, SPOOLES, and for
// models too large for a direct solver's memory, the iterative solver.
const ccx = resolveTools().ccx
const available = ccx === null ? new Set() : await runLive(ccxSolvers(ccx))
const SOLVERS: readonly LinearSolver[] = (
  ["pastix", "spooles", "iterative-scaling"] as const
).filter((s) => available.has(s))

describe.each(SOLVERS)("solver %s", (solver) => {
  describe("cantilever 100 x 10 x 10, root fixed, 100 N down at the tip", () => {
    const L = 100
    const b = 10
    const h = 10
    const F = 100
    const I = (b * h ** 3) / 12
    const A = b * h

    const solve = async () => {
      const part = await meshPart("cantilever", 2)
      const root = part.face(planeWithNormal([-1, 0, 0]))
      const tip = part.face(planeWithNormal([1, 0, 0]))
      const top = part.face(planeWithNormal([0, 0, 1]))
      const result = await runLive(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [{ kind: "fixed", nodes: nodesOf(part, root) }],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [{ kind: "faceForce", faces: elementFacesOf(part, tip), total: [0, 0, -F] }],
          workDir: part.workDir,
          solver,
        }),
      )
      return { part, tip, top, result }
    }

    it("matches Timoshenko tip deflection within 2% and Mc/I within 5%, in equilibrium", async () => {
      const { part, tip, top, result } = await solve()

      // Euler–Bernoulli bending FL³/3EI plus Timoshenko shear FL/(κGA), κ = 10(1+ν)/(12+11ν)
      // for a rectangle (Cowper 1966). Timoshenko & Gere, Mechanics of Materials, §9.
      const kappa = (10 * (1 + steel.nu)) / (12 + 11 * steel.nu)
      const deflection = (F * L ** 3) / (3 * steel.E * I) + (F * L) / (kappa * G * A)
      const tipUz = mean(nodesOf(part, tip).map((n) => component(result.displacement, 3, n, 2)))
      report(solver, "cantilever tip deflection [mm]", -tipUz, deflection)
      expect(relativeError(-tipUz, deflection)).toBeLessThan(0.02)

      // Bending stress σ = M c / I with M = F (L − x), c = h/2, on the top fibre (tension),
      // averaged over top-face nodes within ±1 mm of x (σ is linear in x, so the window is unbiased).
      for (const x of [25, 50]) {
        const sigma = (F * (L - x) * (h / 2)) / I
        const window = nodesOf(part, top).filter((n) => Math.abs(coord(part.mesh, n)[0] - x) <= 1)
        const computed = mean(window.map((n) => component(result.stress, 6, n, 0)))
        report(solver, `cantilever bending stress at x=${x} [MPa]`, computed, sigma)
        expect(relativeError(computed, sigma)).toBeLessThan(0.05)
      }

      expect(result.appliedTotal[2]).toBeCloseTo(-F, 9)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
    })
  })

  describe("plate with a hole in tension (200 x 100 x 5, d = 20)", () => {
    it("matches the Heywood stress concentration factor within 5%", async () => {
      const W = 100
      const t = 5
      const d = 20
      const sigmaGross = 100
      const part = await meshPart("plate-with-hole", 4, (index) => [
        { faces: index.faces.filter((f) => f.kind === "cylinder").map((f) => f.id), size: 0.5 },
      ])
      const left = part.face(planeWithNormal([-1, 0, 0]))
      const right = part.face(planeWithNormal([1, 0, 0]))
      const hole = part.face((f) => f.kind === "cylinder")

      // Hold the left end with ux = 0 (a symmetry plane of a plate twice as long), plus the
      // minimum extra constraints that leave Poisson contraction free: one node fixed at
      // (-100, 0, 0) and one node at (-100, 40, 0) held in z.
      const leftNodes = nodesOf(part, left)
      const closest = (target: Vec3) =>
        leftNodes.reduce((best, n) =>
          Math.hypot(...coord(part.mesh, n).map((c, i) => c - (target[i] ?? 0))) <
          Math.hypot(...coord(part.mesh, best).map((c, i) => c - (target[i] ?? 0)))
            ? n
            : best,
        )
      const anchor = closest([-100, 0, 0])
      const second = closest([-100, 40, 0])
      expect(Math.abs(coord(part.mesh, anchor)[1])).toBeLessThan(1e-9)

      const result = await runLive(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [
            { kind: "sliding", nodes: leftNodes, normal: [-1, 0, 0] },
            { kind: "fixed", nodes: [anchor] },
            { kind: "sliding", nodes: [second], normal: [0, 0, 1] },
          ],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [
            {
              kind: "faceForce",
              faces: elementFacesOf(part, right),
              total: [sigmaGross * W * t, 0, 0],
            },
          ],
          workDir: part.workDir,
          solver,
        }),
      )

      // Heywood (Designing by Photoelasticity, 1952), as given in Pilkey & Pilkey, Peterson's
      // Stress Concentration Factors, 3rd ed., eq. (4.4): Kt,net = 2 + (1 − d/W)³, net stress
      // σ_net = σ_gross / (1 − d/W). Referred to the gross stress: Kt = Kt,net / (1 − d/W) = 3.14.
      const ratio = d / W
      const ktGross = (2 + (1 - ratio) ** 3) / (1 - ratio)
      const peak = Math.max(...nodesOf(part, hole).map((n) => component(result.stress, 6, n, 0)))
      report(solver, "plate with hole Kt (gross)", peak / sigmaGross, ktGross)
      expect(relativeError(peak / sigmaGross, ktGross)).toBeLessThan(0.05)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
    })
  })

  describe("Lamé thick-walled cylinder (a = 50, b = 100) under internal pressure", () => {
    const a = 50
    const b = 100
    const p = 10

    let cached:
      | Promise<{ part: Part; result: SolveResult; inner: number[]; nodes: (n: number) => Vec3 }>
      | undefined
    const solve = () =>
      (cached ??= (async () => {
        const part = await meshPart("thick-cylinder", 5, (index) => [
          {
            faces: index.faces
              .filter((f) => f.kind === "cylinder" && f.concave === true)
              .map((f) => f.id),
            size: 2.5,
          },
        ])
        const bore = part.face((f) => f.kind === "cylinder" && f.concave === true)
        const result = await runLive(
          solveLinearStatic({
            mesh: part.mesh,
            materials: { all: steel },
            // Quarter model: symmetry planes x = 0 and y = 0, axial plane z = 0 (open ends: σz = 0).
            supports: [
              {
                kind: "sliding",
                nodes: nodesOf(part, part.face(planeWithNormal([-1, 0, 0]))),
                normal: [1, 0, 0],
              },
              {
                kind: "sliding",
                nodes: nodesOf(part, part.face(planeWithNormal([0, -1, 0]))),
                normal: [0, 1, 0],
              },
              {
                kind: "sliding",
                nodes: nodesOf(part, part.face(planeWithNormal([0, 0, -1]))),
                normal: [0, 0, 1],
              },
            ],
            ties: [],
            contacts: [],
            connectors: [],
            loads: [{ kind: "pressure", faces: elementFacesOf(part, bore), value: p }],
            workDir: part.workDir,
            solver,
          }),
        )
        return {
          part,
          result,
          inner: nodesOf(part, bore),
          nodes: (n: number) => coord(part.mesh, n),
        }
      })())

    it("matches the hoop stress at the bore within 5%", async () => {
      const { result, inner, nodes } = await solve()
      // Lamé (Timoshenko & Goodier, Theory of Elasticity, §28): σθ(r) = p a²/(b²−a²) (1 + b²/r²).
      // At r = a: σθ = p (b² + a²)/(b² − a²) = 16.67 MPa.
      const hoop = (p * (b * b + a * a)) / (b * b - a * a)
      const hoopAt = (n: number) => {
        const [x, y] = nodes(n)
        const r2 = x * x + y * y
        const [sxx, syy, sxy] = [0, 1, 3].map((k) => component(result.stress, 6, n, k))
        if (sxx === undefined || syy === undefined || sxy === undefined) return NaN
        // σθθ = (y² σxx + x² σyy − 2xy σxy) / r²
        return (y * y * sxx + x * x * syy - 2 * x * y * sxy) / r2
      }
      const values = inner.map(hoopAt)
      report(solver, "Lamé hoop stress at bore, mean [MPa]", mean(values), hoop)
      const worst = values.reduce((w, v) =>
        relativeError(v, hoop) > relativeError(w, hoop) ? v : w,
      )
      report(solver, "Lamé hoop stress at bore, worst node [MPa]", worst, hoop)
      expect(relativeError(mean(values), hoop)).toBeLessThan(0.05)
      expect(relativeError(worst, hoop)).toBeLessThan(0.05)
    })

    it("balances the pressure resultant on the curved bore within 0.1%", async () => {
      const { part, result } = await solve()
      // Resultant of p over a quarter bore: p · a · L along (1, 1, 0).
      expect(result.appliedTotal[0]).toBeCloseTo(p * a * 20, 0)
      expect(result.appliedTotal[1]).toBeCloseTo(p * a * 20, 0)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
    })
  })

  describe("equilibrium and support kinematics", () => {
    it("balances a pure torque, whose net applied force is zero, within 0.1%", async () => {
      const part = await meshPart("cantilever", 2.5)
      const root = part.face(planeWithNormal([-1, 0, 0]))
      const tip = part.face(planeWithNormal([1, 0, 0]))
      const result = await runLive(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [{ kind: "fixed", nodes: nodesOf(part, root) }],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [
            {
              kind: "remote",
              faces: elementFacesOf(part, tip),
              total: [0, 0, 0],
              point: [100, 0, 0],
              moment: [10_000, 0, 0],
            },
          ],
          workDir: part.workDir,
          solver,
        }),
      )
      // |Σ applied| is rounding noise here; a residual divided by it would be meaningless.
      expect(Math.hypot(...result.appliedTotal)).toBeLessThan(1e-6)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
    })

    it("balances gravity within 0.1%", async () => {
      const part = await meshPart("cantilever", 2.5)
      const root = part.face(planeWithNormal([-1, 0, 0]))
      const result = await runLive(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [{ kind: "fixed", nodes: nodesOf(part, root) }],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [{ kind: "gravity", accel: [0, 0, -9810] }],
          workDir: part.workDir,
          solver,
        }),
      )
      // Weight = ρ V g = 7.85e-9 t/mm³ · 10 000 mm³ · 9810 mm/s² = 0.770 N.
      expect(result.appliedTotal[2]).toBeCloseTo(-steel.density * 10_000 * 9810, 6)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
    })

    it("holds the L bracket by two pinned holes under a bearing load, and reports each reaction", async () => {
      const part = await meshPart("l-bracket", 2.5)
      const mounts = part.index.faces.filter(cylinderOf(3.25))
      const tab = part.face(cylinderOf(4))
      const result = await runLive(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: mounts.map((m) => ({
            kind: "pinned" as const,
            nodes: nodesOf(part, m),
            axis: m.axis,
          })),
          ties: [],
          contacts: [],
          connectors: [],
          loads: [
            {
              kind: "bearing",
              faces: elementFacesOf(part, tab),
              total: [0, 0, -500],
              axis: tab.axis,
            },
          ],
          workDir: part.workDir,
          solver,
        }),
      )
      expect(result.appliedTotal[2]).toBeCloseTo(-500, 6)
      expect(Math.hypot(result.appliedTotal[0], result.appliedTotal[1])).toBeLessThan(0.5)
      expect(result.reactions).toHaveLength(2)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
      // Symmetric about x = 30: the two holes share the vertical load.
      expect(result.reactions[0]?.[2]).toBeCloseTo(250, -1)
      expect(result.reactions[1]?.[2]).toBeCloseTo(250, -1)
    })

    it("transfers a remote force and moment to a face in equilibrium", async () => {
      const part = await meshPart("l-bracket", 2.5)
      const bottom = part.face(planeWithNormal([0, 0, -1]))
      const top = part.face((f) => planeWithNormal([0, 0, 1])(f) && near(f.centroid[2], 30, 1e-6))
      const result = await runLive(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [{ kind: "fixed", nodes: nodesOf(part, bottom) }],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [
            {
              kind: "remote",
              faces: elementFacesOf(part, top),
              total: [0, 200, -100],
              point: [30, 20, 50],
              moment: [1000, 0, 0],
            },
          ],
          workDir: part.workDir,
          solver,
        }),
      )
      expect(result.appliedTotal[1]).toBeCloseTo(200, 9)
      expect(result.appliedTotal[2]).toBeCloseTo(-100, 9)
      expect(equilibriumError(part, result)).toBeLessThan(1e-3)
      // The nodal reactions add up to the support total (ccx prints 7 digits per node) and
      // balance the applied moment.
      ;[...result.nodalReactions.values()]
        .reduce<Vec3>((s, r) => [s[0] + r[0], s[1] + r[1], s[2] + r[2]], [0, 0, 0])
        .forEach((c, k) => expect(c).toBeCloseTo(result.reactions[0]?.[k] ?? NaN, 3))
      const momentAboutOrigin = (forces: ReadonlyMap<number, Vec3>): Vec3 =>
        [...forces].reduce<Vec3>(
          (s, [n, f]) => {
            const [x = NaN, y = NaN, z = NaN] = [0, 1, 2].map((k) => part.mesh.nodes[3 * n + k])
            return [
              s[0] + y * f[2] - z * f[1],
              s[1] + z * f[0] - x * f[2],
              s[2] + x * f[1] - y * f[0],
            ]
          },
          [0, 0, 0],
        )
      const applied = momentAboutOrigin(result.nodalLoads)
      const reacted = momentAboutOrigin(result.nodalReactions)
      // The remote load's moment about the origin: (30, 20, 50) × (0, 200, −100) + (1000, 0, 0).
      expect(applied[0]).toBeCloseTo(20 * -100 - 50 * 200 + 1000, 6)
      expect(Math.hypot(...applied.map((m, k) => m + (reacted[k] ?? NaN)))).toBeLessThan(
        1e-3 * Math.hypot(...applied),
      )
    })

    it("refuses an unsupported part with RigidBodyMotion instead of numbers", async () => {
      const part = await meshPart("cantilever", 5)
      const tip = part.face(planeWithNormal([1, 0, 0]))
      const error = await failureOf(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [{ kind: "faceForce", faces: elementFacesOf(part, tip), total: [0, 0, -100] }],
          workDir: part.workDir,
          solver,
        }),
      )
      expect(error.code).toBe("RigidBodyMotion")
      expect(error.fix).toMatch(/support/i)
    })

    it("names the free rotation when a part hangs on one pinned hole", async () => {
      const part = await meshPart("l-bracket", 4)
      const tab = part.face(cylinderOf(4))
      const top = part.face((f) => planeWithNormal([0, 0, 1])(f) && near(f.centroid[2], 5, 1e-6))
      const error = await failureOf(
        solveLinearStatic({
          mesh: part.mesh,
          materials: { all: steel },
          supports: [
            {
              kind: "pinned",
              nodes: nodesOf(part, tab),
              axis: tab.axis,
            },
          ],
          ties: [],
          contacts: [],
          connectors: [],
          loads: [{ kind: "faceForce", faces: elementFacesOf(part, top), total: [0, 0, -100] }],
          workDir: part.workDir,
          solver,
        }),
      )
      expect(error.code).toBe("RigidBodyMotion")
      expect(error.message).toContain("rotate about the axis (0, 1, 0) through (30, ")
    })
  })
})
