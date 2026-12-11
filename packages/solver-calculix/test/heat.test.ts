/**
 * The heat step against closed forms, with real Gmsh meshes and real CalculiX runs, on the
 * 100 x 10 x 10 bar of examples/cantilever.step (along X, root at x = 0).
 */
import { describe, expect, it } from "vitest"
import { solveHeat, transientSchedule } from "../src/heat.ts"
import type { HeatBoundary } from "../src/thermal-loads.ts"
import { elementFacesOf, meshPart, nodesOf, planeWithNormal, runLive, workDir } from "./fixtures.ts"
import { oneTet } from "./one-tet.ts"

/** Steel-like, in the internal units: k mW/(mm·K), c mJ/(t·K), ρ t/mm³. */
const steel = { E: 210_000, nu: 0.3, density: 7.85e-9, conductivity: 50, specificHeat: 5e8 }

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)
const balanceOf = (heat: readonly number[]) => {
  const into = sum(heat.filter((q) => q > 0))
  const out = -sum(heat.filter((q) => q < 0))
  return Math.abs(into - out) / Math.max(into, out)
}

describe("steady heat", () => {
  it("conducts linearly through a plane wall, and the heat in equals the heat out (Incropera §3.1)", async () => {
    const part = await meshPart("cantilever", 4)
    const hot = part.face(planeWithNormal([-1, 0, 0]))
    const cold = part.face(planeWithNormal([1, 0, 0]))
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries: [
          { kind: "temperature", nodes: nodesOf(part, hot), value: 100 },
          { kind: "temperature", nodes: nodesOf(part, cold), value: 20 },
        ],
        initial: 20,
        transient: null,
        workDir: part.workDir,
      }),
    )
    expect(result.frames).toHaveLength(1)
    const [frame] = result.frames
    if (frame === undefined) throw new Error("no frame")
    // T(x) = 100 − 0.8 x everywhere.
    for (let n = 0; n < part.mesh.nodes.length / 3; n++) {
      const x = part.mesh.nodes[3 * n] ?? NaN
      expect(Math.abs((frame.temperature[n] ?? NaN) - (100 - 0.8 * x))).toBeLessThan(1e-3)
    }
    // q = k ΔT / L = 50 × 80 / 100 = 40 mW/mm² through 100 mm²: 4 W in at the hot end, out at the cold.
    const [into = NaN, out = NaN] = result.heat[0] ?? []
    expect(into).toBeCloseTo(4000, 0)
    expect(out).toBeCloseTo(-4000, 0)
    expect(frame.flux[0]).toBeCloseTo(40, 3)
  })

  it("balances a flux in against convection out to within 0.1 %", async () => {
    const part = await meshPart("cantilever", 4)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const sides = part.index.faces.filter((f) => f.id !== root.id)
    const boundaries: HeatBoundary[] = [
      { kind: "flux", faces: elementFacesOf(part, root), value: 0.5 },
      {
        kind: "convection",
        faces: sides.flatMap((f) => elementFacesOf(part, f)),
        h: 0.025,
        ambient: 20,
      },
    ]
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries,
        initial: 20,
        transient: null,
        workDir: part.workDir,
      }),
    )
    const heat = result.heat[0] ?? []
    // 0.5 mW/mm² over 100 mm² is 50 mW in.
    expect(heat[0]).toBeCloseTo(50, 6)
    expect(balanceOf(heat)).toBeLessThan(1e-3)
  })

  it("radiates in absolute temperature: a face at 200 °C to 20 °C balances the conduction", async () => {
    const part = await meshPart("cantilever", 4)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const tip = part.face(planeWithNormal([1, 0, 0]))
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries: [
          { kind: "temperature", nodes: nodesOf(part, root), value: 200 },
          { kind: "radiation", faces: elementFacesOf(part, tip), emissivity: 0.8, ambient: 20 },
        ],
        initial: 100,
        transient: null,
        workDir: part.workDir,
      }),
    )
    const heat = result.heat[0] ?? []
    expect(balanceOf(heat)).toBeLessThan(1e-3)
    // 1D: k (200 − Ts) / L = εσ((Ts+273.15)⁴ − 293.15⁴), solved for Ts by bisection.
    const sigma = 5.670374419e-11
    const residual = (ts: number) =>
      (50 * (200 - ts)) / 100 - 0.8 * sigma * ((ts + 273.15) ** 4 - 293.15 ** 4)
    let [lo, hi] = [20, 200]
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (residual(mid) > 0) lo = mid
      else hi = mid
    }
    const tipNode = nodesOf(part, tip)[0] ?? 0
    expect(result.frames[0]?.temperature[tipNode]).toBeCloseTo((lo + hi) / 2, 2)
  })

  it("puts convection on the face CalculiX numbers it: each of a tet's four faces balances", async () => {
    // A wrong face label would cool another face than the one integrated, and not balance.
    for (const face of [1, 2, 3, 4] as const) {
      const mesh = oneTet()
      // The corner opposite each face: F1 = 1-2-3 is opposite 4, F2 = 1-4-2 opposite 3, ...
      const opposite = { 1: 3, 2: 2, 3: 0, 4: 1 }[face]
      const result = await runLive(
        solveHeat({
          mesh,
          materials: { all: steel },
          boundaries: [
            { kind: "temperature", nodes: [opposite], value: 100 },
            { kind: "convection", faces: [[0, face]], h: 0.5, ambient: 0 },
          ],
          initial: 50,
          transient: null,
          workDir: workDir(),
        }),
      )
      expect(balanceOf(result.heat[0] ?? []), `face ${face}`).toBeLessThan(1e-3)
    }
  })

  it("balances a fin whose temperature falls steeply along its convecting faces", async () => {
    // The film heat is integrated with ccx's own face rule: with the exact rule a coarse fin read
    // 0.3% apart, the gap between two quadratures, not heat lost.
    const part = await meshPart("cantilever", 5)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const others = part.index.faces.filter((f) => f.id !== root.id)
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries: [
          { kind: "temperature", nodes: nodesOf(part, root), value: 100 },
          {
            kind: "convection",
            faces: others.flatMap((f) => elementFacesOf(part, f)),
            h: 0.025,
            ambient: 20,
          },
        ],
        initial: 20,
        transient: null,
        workDir: part.workDir,
      }),
    )
    expect(balanceOf(result.heat[0] ?? [])).toBeLessThan(1e-4)
  })
})

describe("transient heat", () => {
  it("schedules increments densest at the start, with a knot where a profile turns", () => {
    const steps = transientSchedule(
      600,
      [
        [
          [0, 1],
          [300, 1],
          [300.5, 0],
        ],
      ],
      1,
    )
    expect(steps[0]?.from).toBe(0)
    expect(steps.at(-1)?.to).toBe(600)
    expect(steps.some((s) => s.to === 300)).toBe(true)
    for (const [i, s] of steps.entries()) if (i > 0) expect(s.from).toBe(steps[i - 1]?.to)
    expect(transientSchedule(600, [], 2)[0]?.increments).toBe(8)
  })

  it("cools a small bar as a lumped body, and the energy stored equals the energy out", async () => {
    const part = await meshPart("cantilever", 5)
    const faces = part.index.faces.flatMap((f) => elementFacesOf(part, f))
    // Biot = h (V/A) / k ≈ 0.025 × 2.38 / 50 ≈ 0.001: the bar stays nearly uniform.
    const h = 0.025
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries: [{ kind: "convection", faces, h, ambient: 20 }],
        initial: 200,
        transient: { duration: 600, refine: 1 },
        workDir: part.workDir,
      }),
    )
    const volume = 100 * 10 * 10
    const area = 4 * 100 * 10 + 2 * 10 * 10
    const tau = (steel.density * steel.specificHeat * volume) / (h * area)
    const last = result.frames.at(-1)
    if (last === undefined) throw new Error("no frames")
    expect(last.time).toBeCloseTo(600, 6)
    // T(t) = T∞ + (T0 − T∞) e^(−t/τ) (Incropera §5.2), within 1 % of the 180 K span.
    const exact = 20 + 180 * Math.exp(-600 / tau)
    const energy = result.energy
    if (energy === null) throw new Error("no energy")
    const through = sum(energy.boundaries)
    expect(Math.abs(energy.stored - through) / Math.abs(energy.stored)).toBeLessThan(0.01)
    expect(Math.abs((last.temperature[0] ?? NaN) - exact)).toBeLessThan(1.8)
  })

  it("switches a heat power off at its profile's time, and still balances the energy", async () => {
    const part = await meshPart("cantilever", 5)
    const root = part.face(planeWithNormal([-1, 0, 0]))
    const others = part.index.faces.filter((f) => f.id !== root.id)
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries: [
          {
            kind: "facePower",
            faces: elementFacesOf(part, root),
            total: 5000,
            profile: [
              [0, 1],
              [200, 1],
              [201, 0],
            ],
          },
          {
            kind: "convection",
            faces: others.flatMap((f) => elementFacesOf(part, f)),
            h: 0.025,
            ambient: 20,
          },
        ],
        initial: 20,
        transient: { duration: 600, refine: 1 },
        workDir: part.workDir,
      }),
    )
    const energy = result.energy
    if (energy === null) throw new Error("no energy")
    // 5 W for 200 s plus the ramp's half second: about 1,001 J in (1.0e6 mJ).
    expect(energy.boundaries[0]).toBeGreaterThan(0.99e6)
    expect(energy.boundaries[0]).toBeLessThan(1.01e6)
    const through = sum(energy.boundaries)
    expect(Math.abs(energy.stored - through) / Math.abs(energy.stored)).toBeLessThan(0.01)
    // Off after 201 s: the hottest moment is then, not at the end.
    const peaks = result.frames.map((f) => Math.max(...f.temperature))
    const hottest = result.frames[peaks.indexOf(Math.max(...peaks))]
    expect(hottest?.time).toBeGreaterThan(195)
    expect(hottest?.time).toBeLessThan(210)
  })

  it("balances the energy of a face stepped to a new temperature", async () => {
    // ccx's printed heat at a held node leaves out the heat its row stores; counted back in, a
    // sudden surface temperature reads 0.4% apart on this mesh (1.3% without it), inside the 1%
    // the energy check passes. The rest is the step's first increments, where the capacity
    // CalculiX stores and the consistent integral here differ most.
    const part = await meshPart("cantilever", 3)
    const end = part.face(planeWithNormal([-1, 0, 0]))
    const result = await runLive(
      solveHeat({
        mesh: part.mesh,
        materials: { all: steel },
        boundaries: [{ kind: "temperature", nodes: nodesOf(part, end), value: 100 }],
        initial: 20,
        transient: { duration: 20, refine: 1 },
        workDir: part.workDir,
      }),
    )
    const energy = result.energy
    if (energy === null) throw new Error("no energy")
    expect(Math.abs(energy.stored - sum(energy.boundaries)) / energy.stored).toBeLessThan(0.006)
  })
})
