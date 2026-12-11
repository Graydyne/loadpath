import { BodyIdSchema, FaceIdSchema } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import type { ElementFace, VolumeMesh } from "../src/types.ts"
import { unzip } from "../src/unzip.ts"

/*
 * Node unzipping (assemblies spec 04 §10) on hand-built C3D10 tetrahedra: A on top of the
 * triangle O-X-Y, B under it, C beside A on the face O-X-Z.
 */

type P = readonly [number, number, number]
const O: P = [0, 0, 0]
const X: P = [1, 0, 0]
const Y: P = [0, 1, 0]
const Z: P = [0, 0, 1]
const DOWN: P = [0, 0, -1]
const SIDE: P = [0.3, -1, 0.3]

const bA = BodyIdSchema.make("body1")
const bB = BodyIdSchema.make("body2")
const bC = BodyIdSchema.make("body3")
const fAB = FaceIdSchema.make("f-ab")
const fAC = FaceIdSchema.make("f-ac")
const fTop = FaceIdSchema.make("f-top")

/** Builds C3D10 elements from corner points, sharing nodes at equal positions. */
const build = (tets: readonly (readonly [P, P, P, P])[]) => {
  const nodes: number[] = []
  const index = new Map<string, number>()
  const node = (p: readonly number[]) => {
    const key = p.map((v) => v.toFixed(6)).join(",")
    const known = index.get(key)
    if (known !== undefined) return known
    index.set(key, nodes.length / 3)
    for (const v of p) nodes.push(v)
    return nodes.length / 3 - 1
  }
  const mid = (a: P, b: P) => [0, 1, 2].map((k) => ((a[k] ?? 0) + (b[k] ?? 0)) / 2)
  const elements = tets.flatMap(([a, b, c, d]) => [
    node(a),
    node(b),
    node(c),
    node(d),
    node(mid(a, b)),
    node(mid(b, c)),
    node(mid(c, a)),
    node(mid(a, d)),
    node(mid(b, d)),
    node(mid(c, d)),
  ])
  return { nodes: Float64Array.from(nodes), elements: Uint32Array.from(elements) }
}

/** F1 = corners 1-2-3 of each element (the shared triangles are written as each tet's first three corners). */
const F1 = (e: number): ElementFace => [e, 1]
const F2 = (e: number): ElementFace => [e, 2]

/** Each element's node at `slot`. */
const nodeOf = (m: VolumeMesh, e: number, slot: number) => m.elements[10 * e + slot]

const meshOf = (withC: boolean): VolumeMesh => {
  const tets: (readonly [P, P, P, P])[] = [
    [O, X, Y, Z],
    [O, Y, X, DOWN],
    ...(withC ? [[O, X, Z, SIDE] as const] : []),
  ]
  const { nodes, elements } = build(tets)
  const sides: VolumeMesh["bodies"]["interfaceSides"] = {
    [fAB]: { [bA]: [F1(0)], [bB]: [F1(1)] },
    ...(withC ? { [fAC]: { [bA]: [F2(0)], [bC]: [F1(2)] } } : {}),
  }
  return {
    nodes,
    elements,
    faceNodeSets: { [fTop]: [0, 1, 2, 4, 5, 6] },
    faceElementFaces: { [fTop]: [F1(0)] },
    surfaceTriangles: new Uint32Array(),
    bodies: {
      ids: withC ? [bA, bB, bC] : [bA, bB],
      elementBody: Uint16Array.from(withC ? [0, 1, 2] : [0, 1]),
      interfaceSides: sides,
    },
  }
}

describe("unzipping a conformal mesh", () => {
  it("gives the second body its own copy of every interface node", () => {
    const mesh = meshOf(false)
    const { mesh: out, pairs } = unzip(mesh, new Set([fAB]))
    expect(out.nodes.length / 3).toBe(mesh.nodes.length / 3 + 6)
    expect(Array.from(out.elements.subarray(0, 10))).toEqual(
      Array.from(mesh.elements.subarray(0, 10)),
    )
    expect(Array.from(out.elements.subarray(10, 20))).not.toEqual(
      Array.from(mesh.elements.subarray(10, 20)),
    )
    expect(pairs[fAB]).toHaveLength(6)
    for (const [a, b] of pairs[fAB] ?? []) {
      expect(a).not.toBe(b)
      expect(Array.from(out.nodes.subarray(3 * b, 3 * b + 3))).toEqual(
        Array.from(out.nodes.subarray(3 * a, 3 * a + 3)),
      )
    }
    // Both sides of the separated face are skin now, wound outward.
    expect(out.surfaceTriangles.length).toBe(12)
  })

  it("keeps a node shared by the bodies still bonded there", () => {
    const mesh = meshOf(true)
    const { mesh: out } = unzip(mesh, new Set([fAB]))
    // The edge O-X is on both faces: A and C stay on one copy (their face is bonded), B gets its own.
    expect(nodeOf(out, 2, 0)).toBe(nodeOf(out, 0, 0))
    expect(nodeOf(out, 1, 0)).not.toBe(nodeOf(out, 0, 0))
    // Only the six nodes of A-B are copied, once each.
    expect(out.nodes.length / 3).toBe(mesh.nodes.length / 3 + 6)
  })

  it("returns the same mesh object when nothing is separated", () => {
    const mesh = meshOf(true)
    expect(unzip(mesh, new Set()).mesh).toBe(mesh)
    expect(unzip(mesh, new Set([fTop])).mesh).toBe(mesh)
  })

  it("is deterministic", () => {
    const mesh = meshOf(true)
    const a = unzip(mesh, new Set([fAB, fAC]))
    const b = unzip(mesh, new Set([fAB, fAC]))
    expect(Array.from(a.mesh.elements)).toEqual(Array.from(b.mesh.elements))
    expect(a.pairs).toEqual(b.pairs)
  })

  it("rewrites a face's node set to its own side's copies", () => {
    const mesh = meshOf(false)
    const { mesh: out } = unzip(mesh, new Set([fAB]))
    expect([...(out.faceNodeSets[fTop] ?? [])].toSorted((x, y) => x - y)).toEqual(
      [...(mesh.faceNodeSets[fTop] ?? [])].toSorted((x, y) => x - y),
    )
  })
})
