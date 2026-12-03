import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import { type GeometryIndex, type LoadpathError, loadpathError } from "@loadpath/contracts"
import { importGeometry, type Tessellation } from "@loadpath/mesher-gmsh"
import { Effect, Result } from "effect"
import { faceTag } from "./pipeline/fields.ts"

export interface ImportedGeometry {
  readonly index: GeometryIndex
  readonly tessellation: PackedTessellation
}

/** All faces' display triangles in one set of arrays, as served to the UI. */
export interface PackedTessellation {
  /** xyz per vertex, mm. */
  readonly positions: Float32Array
  /** Outward unit normal per vertex. */
  readonly normals: Float32Array
  /** Triangles, counter-clockwise from outside. */
  readonly indices: Uint32Array
  /** Gmsh face tag per triangle (face "f12" → 12). */
  readonly faceIds: Uint32Array
}

export const packTessellation = (faces: Tessellation): PackedTessellation => {
  const vertices = faces.reduce((n, f) => n + f.positions.length / 3, 0)
  const triangles = faces.reduce((n, f) => n + f.indices.length / 3, 0)
  const positions = new Float32Array(vertices * 3)
  const normals = new Float32Array(vertices * 3)
  const indices = new Uint32Array(triangles * 3)
  const faceIds = new Uint32Array(triangles)
  let v = 0
  let t = 0
  for (const face of faces) {
    positions.set(face.positions, v * 3)
    normals.set(face.normals, v * 3)
    for (let i = 0; i < face.indices.length; i++) indices[t * 3 + i] = (face.indices[i] ?? 0) + v
    faceIds.fill(faceTag(face.faceId), t, t + face.indices.length / 3)
    v += face.positions.length / 3
    t += face.indices.length / 3
  }
  return { positions, normals, indices, faceIds }
}

const sha256 = async (path: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex")

/** Import a STEP file: the contract's GeometryIndex (with source) and its packed tessellation. */
export const importStep = async (
  absolutePath: string,
  scratchDir: string,
): Promise<Result.Result<ImportedGeometry, LoadpathError>> => {
  const exists = await stat(absolutePath).then(
    (s) => s.isFile(),
    () => false,
  )
  if (!exists) {
    return Result.fail(
      loadpathError(
        "FileNotFound",
        `There is no file at ${absolutePath}.`,
        "Check the path; relative paths are resolved against the study folder.",
      ),
    )
  }
  const imported = await Effect.runPromise(Effect.result(importGeometry(absolutePath, scratchDir)))
  if (Result.isFailure(imported)) {
    const e = imported.failure
    return Result.fail(
      loadpathError(
        e.code,
        e.message,
        e.fix,
        e.details === undefined ? undefined : { log: e.details },
      ),
    )
  }
  const { index, tessellation } = imported.success
  return Result.succeed({
    index: {
      source: { kind: "step", path: absolutePath, sha256: await sha256(absolutePath), units: "mm" },
      bodies: index.bodies,
      faces: index.faces,
      edges: index.edges,
    },
    tessellation: packTessellation(tessellation),
  })
}
