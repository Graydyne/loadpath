import { describe, expect, it } from "vitest"
import { Result } from "effect"
import { solveLinearStatic, type ElementFace, type Vec3 } from "../src/index.ts"
import { cylinderOf, failureOf, meshPart, runLive, workDir } from "./fixtures.ts"
import { compiledLoads, compiledOrThrow } from "./compile.ts"
import { oneTet } from "./one-tet.ts"

const material = { E: 1000, nu: 0.3, density: 0 }
const norm = (v: Vec3) => Math.hypot(v[0], v[1], v[2])
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]

describe("loads on curved quadratic faces", () => {
  it("reports reactions that balance a pressure on a curved face whose nodes are supported", async () => {
    // Face F1 (z = 0) curved by moving two of its midside nodes; its corners are held, so the
    // reaction there is RF minus the pressure's nodal share, which must be the share ccx applied.
    const mesh = oneTet({ 4: [0, 0, -0.15], 5: [0.15, 0.15, 0] })
    const result = await runLive(
      solveLinearStatic({
        mesh,
        materials: { all: material },
        supports: [{ kind: "fixed", nodes: [0, 1, 2, 3] }],
        ties: [],
        contacts: [],
        connectors: [],
        loads: [{ kind: "pressure", faces: [[0, 1]], value: 1 }],
        workDir: workDir(),
      }),
    )
    const residual = add(result.reactions[0] ?? [NaN, NaN, NaN], result.appliedTotal)
    expect(norm(residual)).toBeLessThan(1e-6 * norm(result.appliedTotal))
  })

  it("refuses a bearing force with a component along the hole axis instead of dropping it", async () => {
    const error = await failureOf(
      solveLinearStatic({
        mesh: oneTet(),
        materials: { all: material },
        supports: [{ kind: "fixed", nodes: [0, 1, 2, 3] }],
        ties: [],
        contacts: [],
        connectors: [],
        loads: [
          {
            kind: "bearing",
            faces: [[0, 2]],
            total: [100, 0, 50],
            axis: { origin: [0, 0, 0], direction: [0, 0, 1] },
          },
        ],
        workDir: workDir(),
      }),
    )
    expect(error.code).toBe("BadRequest")
    expect(error.message).toMatch(/axis/)
  })

  describe("bearing on part of a hole (the 8 mm tab hole of the L bracket)", async () => {
    const part = await meshPart("l-bracket", 4)
    const hole = part.face(cylinderOf(4))
    const axis = hole.axis
    const all = part.mesh.faceElementFaces[hole.id] ?? []
    // The half of the hole on the +x side of its axis.
    const half = all.filter(([e]) => {
      let x = 0
      for (let k = 0; k < 4; k++)
        x += part.mesh.nodes[3 * (part.mesh.elements[10 * e + k] ?? 0)] ?? 0
      return x / 4 > axis.origin[0]
    })
    const applied = (faces: readonly ElementFace[], total: Vec3) => {
      const compiled = compiledOrThrow(
        part.mesh,
        [{ kind: "bearing", faces, total, axis }],
        material.density,
      )
      return compiled.appliedTotal
    }

    it.each([0, 30, 45, 60, 90])("applies exactly the requested force at %i° from +x", (deg) => {
      const a = (deg * Math.PI) / 180
      const total: Vec3 = [1000 * Math.cos(a), 0, -1000 * Math.sin(a)]
      const faceSets = deg < 90 ? [all, half] : [all]
      for (const faces of faceSets) {
        expect(norm(add(applied(faces, total), [-total[0], -total[1], -total[2]]))).toBeLessThan(
          1e-6,
        )
      }
    })

    it.each([
      ["away from the selected half", [-1000, 0, 0]],
      ["along the edge of the selected half", [0, 0, -1000]],
    ] as const)("refuses a force pointing %s, which contact pressure cannot carry", (_, total) => {
      const compiled = compiledLoads(
        part.mesh,
        [{ kind: "bearing", faces: half, total, axis }],
        material.density,
      )
      expect(Result.isFailure(compiled) && compiled.failure.message).toBe(
        "Bearing load 0 pushes towards a side of the hole that its faces do not cover, so contact pressure on them cannot carry it.",
      )
    })

    // The equilibrium check balances reactions against what was applied, so it cannot catch a
    // load that applies the wrong force: every load kind with a requested force is checked here.
    it("applies exactly the requested force for every kind of surface load, on curved faces", () => {
      const total: Vec3 = [300, 0, -400]
      const loads = [
        { kind: "faceForce", faces: half, total },
        { kind: "bearing", faces: all, total, axis },
        { kind: "remote", faces: half, total, point: [0, 50, 0], moment: [1e3, 0, 2e3] },
      ] as const
      for (const load of loads) {
        const compiled = compiledOrThrow(part.mesh, [load], material.density)
        expect(norm(add(compiled.appliedTotal, [-300, 0, 400]))).toBeLessThan(1e-6)
      }
    })
  })
})
