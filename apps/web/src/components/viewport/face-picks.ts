import type { FaceId } from "@loadpath/contracts"
import { removedBy, type ClipPlane } from "@loadpath/viewport"

/*
 * Every face under the pointer, nearest first: what Select Other lists and the right-click menu
 * acts on. The part mesh registers this table (`PICK_TABLES`); a raycast that keeps every hit
 * turns into face ids through it, as a click's single hit does in PartMesh.
 */

/** What the part mesh knows to turn a triangle hit into a face. */
export interface PickTable {
  readonly triangleFace: ArrayLike<number>
  readonly faceIds: readonly string[]
  /** Drawn vertex → surface vertex, to test a hit against the section. */
  readonly sourceVertex: ArrayLike<number>
  readonly positions: Float32Array
  readonly clip: ClipPlane | null
}

/** One raycast hit, as three.js reports it. */
export interface TriangleHit {
  readonly faceIndex?: number | null | undefined
  readonly face?: { readonly a: number } | null | undefined
}

/**
 * The faces `hits` (sorted nearest first) cross, each once, nearest first. A hit on the side a
 * section removed is skipped: that part is not drawn.
 */
export function facesAlong(hits: readonly TriangleHit[], table: PickTable): FaceId[] {
  const out: FaceId[] = []
  for (const h of hits) {
    const t = h.faceIndex
    if (t === undefined || t === null) continue
    if (table.clip !== null && h.face) {
      const k = table.sourceVertex[h.face.a] ?? 0
      const p = table.positions
      if (removedBy(table.clip, [p[k * 3] ?? 0, p[k * 3 + 1] ?? 0, p[k * 3 + 2] ?? 0])) continue
    }
    const f = table.faceIds[table.triangleFace[t] ?? -1] as FaceId | undefined
    if (f !== undefined && !out.includes(f)) out.push(f)
  }
  return out
}

/** The part mesh's name in the scene, so the picker finds it. */
export const PART_MESH = "part"

/** The pick table of each part mesh drawn now, set by PartMesh. Typed, unlike `userData`. */
export const PICK_TABLES = new WeakMap<object, PickTable>()
