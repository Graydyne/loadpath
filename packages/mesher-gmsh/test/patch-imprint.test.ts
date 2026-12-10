import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { type ToolServices, ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import {
  type ElementFace,
  type MesherError,
  type PatchImprint,
  type Vec3,
  type VolumeMesh,
  importGeometry,
  mesh,
} from "../src/index.ts"
import { FaceIdSchema } from "@loadpath/contracts"

/*
 * Imprinting patches: the plate with a hole (200 × 100 × 5 mm, z 0..5) gets a disc on its top
 * face and a rectangle on its bottom. Faces the patches do not touch keep their ids, the patched
 * face's id still covers the whole face, and each patch's region is the patch's area.
 */

const STEP = join(import.meta.dirname, "..", "..", "..", "examples", "plate-with-hole.step")
const dirs: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-imprint-")
  dirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const run = <A>(effect: Effect.Effect<A, MesherError, ToolServices>) =>
  Effect.runPromise(Effect.provide(effect, ToolsLive))

/** Area of (element, local face) pairs, from their corner nodes. */
const areaOf = (m: VolumeMesh, faces: readonly ElementFace[]): number => {
  const local = [
    [0, 1, 2],
    [0, 3, 1],
    [1, 3, 2],
    [2, 3, 0],
  ] as const
  const at = (n: number): Vec3 => [
    m.nodes[3 * n] ?? 0,
    m.nodes[3 * n + 1] ?? 0,
    m.nodes[3 * n + 2] ?? 0,
  ]
  let sum = 0
  for (const [e, f] of faces) {
    const [i, j, k] = local[f - 1] ?? [0, 1, 2]
    const corner = (slot: number) => at(m.elements[10 * e + slot] ?? 0)
    const [a, b, c] = [corner(i), corner(j), corner(k)]
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    sum +=
      Math.hypot(
        (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
        (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
        (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
      ) / 2
  }
  return sum
}

describe("patch imprint", () => {
  it("cuts each patch into its face and keeps every face id", async () => {
    const dir = workDir()
    const { index } = await run(importGeometry(STEP, dir))
    const top = index.faces.find((f) => f.kind === "plane" && (f.normal?.[2] ?? 0) > 0.9)
    const bottom = index.faces.find((f) => f.kind === "plane" && (f.normal?.[2] ?? 0) < -0.9)
    if (top === undefined || bottom === undefined) throw new Error("no top or bottom face")
    const patches: PatchImprint[] = [
      {
        key: "disc",
        face: top.id,
        center: [50, 0, 5],
        u: [1, 0, 0],
        v: [0, 1, 0],
        normal: [0, 0, 1],
        shape: { kind: "disc", radius: 10 },
      },
      {
        key: "rectangle",
        face: bottom.id,
        center: [-50, 0, 0],
        u: [1, 0, 0],
        v: [0, -1, 0],
        normal: [0, 0, -1],
        shape: { kind: "rectangle", width: 20, height: 10 },
      },
    ]
    const result = await run(
      mesh({ stepPath: STEP, workDir: dir, globalSize: 6, refinements: [], patches, order: 2 }),
    )
    const ids = index.faces.map((f) => f.id).toSorted()
    expect(Object.keys(result.mesh.faceNodeSets).toSorted()).toEqual(ids)
    // The disc's region is the disc: measured by straight-sided corner triangles, its outline is
    // a polygon of about 12 sides, a few percent under π r².
    const disc = result.patches["disc"]
    const rectangle = result.patches["rectangle"]
    if (disc === undefined || rectangle === undefined) throw new Error("missing patch region")
    const discArea = areaOf(result.mesh, disc.elementFaces) / (Math.PI * 100)
    expect(discArea).toBeGreaterThan(0.9)
    expect(discArea).toBeLessThanOrEqual(1)
    expect(areaOf(result.mesh, rectangle.elementFaces)).toBeCloseTo(200, 1)
    // The patched face still means the whole face.
    const whole = result.mesh.faceElementFaces[FaceIdSchema.make(top.id)] ?? []
    expect(Math.abs(areaOf(result.mesh, whole) / top.area - 1)).toBeLessThan(0.005)
    expect(disc.nodes.every((n) => (result.mesh.faceNodeSets[top.id] ?? []).includes(n))).toBe(true)
  }, 120_000)

  it("cuts a bolt head's bearing ring round the hole a face already has", async () => {
    const dir = workDir()
    const { index } = await run(importGeometry(STEP, dir))
    const top = index.faces.find((f) => f.kind === "plane" && (f.normal?.[2] ?? 0) > 0.9)
    if (top === undefined) throw new Error("no top face")
    // The plate's hole is 20 mm across: a ring from its edge out to 18 mm radius.
    const patches: PatchImprint[] = [
      {
        key: "ring",
        face: top.id,
        center: [0, 0, 5],
        u: [1, 0, 0],
        v: [0, 1, 0],
        normal: [0, 0, 1],
        shape: { kind: "annulus", inner: 10, outer: 18 },
      },
    ]
    const result = await run(
      mesh({ stepPath: STEP, workDir: dir, globalSize: 6, refinements: [], patches, order: 2 }),
    )
    const ring = result.patches["ring"]
    if (ring === undefined) throw new Error("missing ring region")
    const area = areaOf(result.mesh, ring.elementFaces) / (Math.PI * (18 ** 2 - 10 ** 2))
    expect(area).toBeGreaterThan(0.9)
    expect(area).toBeLessThan(1.02)
    expect(Object.keys(result.mesh.faceNodeSets).toSorted()).toEqual(
      index.faces.map((f) => f.id).toSorted(),
    )
  }, 120_000)

  it("keeps each patch on its own face when two faces share a plane", async () => {
    // The bolted tee's flange top is two faces either side of its web, at z = 21, each with a hole.
    const tee = join(import.meta.dirname, "..", "..", "..", "examples", "bolted-tee.step")
    const dir = workDir()
    const { index } = await run(importGeometry(tee, dir))
    const flange = (x: number) =>
      index.faces.find(
        (f) =>
          f.kind === "plane" &&
          (f.normal?.[2] ?? 0) > 0.9 &&
          Math.abs(f.centroid[2] - 21) < 1e-6 &&
          Math.sign(f.centroid[0]) === Math.sign(x),
      )
    const patches = [-40, 40].map((x): PatchImprint => {
      const face = flange(x)
      if (face === undefined) throw new Error("no flange face")
      return {
        key: `ring${x}`,
        face: face.id,
        center: [x, 0, 21],
        u: [1, 0, 0],
        v: [0, 1, 0],
        normal: [0, 0, 1],
        shape: { kind: "annulus", inner: 4.5, outer: 5.85 },
      }
    })
    const result = await run(
      mesh({ stepPath: tee, workDir: dir, globalSize: 5, refinements: [], patches, order: 2 }),
    )
    for (const p of patches) {
      const ring = result.patches[p.key]
      if (ring === undefined) throw new Error(`missing ${p.key}`)
      expect(
        areaOf(result.mesh, ring.elementFaces) / (Math.PI * (5.85 ** 2 - 4.5 ** 2)),
      ).toBeGreaterThan(0.85)
      expect(ring.nodes.every((n) => (result.mesh.faceNodeSets[p.face] ?? []).includes(n))).toBe(
        true,
      )
    }
  }, 120_000)
})
