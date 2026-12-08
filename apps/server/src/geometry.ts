import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import {
  type HealedRepair,
  type LengthUnit,
  type LoadpathError,
  loadpathError,
} from "@loadpath/contracts"
import {
  healGeometry,
  importGeometry,
  type MesherError,
  type Tessellation,
} from "@loadpath/mesher-gmsh"
import { STEP_HEADER_BYTES, stepProducer } from "@loadpath/study"
import type { ToolServices } from "@loadpath/tools"
import type { ImportedGeometry, PackedTessellation } from "@loadpath/session-core"
import { Effect, type Layer, Result } from "effect"
import { faceTag } from "./pipeline/fields.ts"

const packTessellation = (faces: Tessellation): PackedTessellation => {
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

/** The file's bytes, hashed, and the program its STEP header names (null when none). */
const fingerprint = async (path: string): Promise<{ sha256: string; producer: string | null }> => {
  const bytes = await readFile(path)
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    producer: stepProducer(bytes.subarray(0, STEP_HEADER_BYTES).toString("latin1")),
  }
}

const fromMesher = (e: MesherError): LoadpathError =>
  loadpathError(e.code, e.message, e.fix, e.details === undefined ? undefined : { log: e.details })

/** geometry.heal: write a healed copy of the STEP file at `absolutePath` to `outPath`. */
export const healStep = async (
  absolutePath: string,
  outPath: string,
  tolerance: number,
  tools: Layer.Layer<ToolServices>,
  units?: LengthUnit,
): Promise<Result.Result<HealedRepair, LoadpathError>> =>
  Result.mapError(
    await Effect.runPromise(
      Effect.result(healGeometry(absolutePath, outPath, tolerance, units)).pipe(
        Effect.provide(tools),
      ),
    ),
    fromMesher,
  )

/** Import a STEP file: the contract's GeometryIndex (with source) and its packed tessellation. */
export const importStep = async (
  absolutePath: string,
  scratchDir: string,
  tools: Layer.Layer<ToolServices>,
  units?: LengthUnit,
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
  const imported = await Effect.runPromise(
    Effect.result(importGeometry(absolutePath, scratchDir, units)).pipe(Effect.provide(tools)),
  )
  if (Result.isFailure(imported)) return Result.fail(fromMesher(imported.failure))
  const { index, tessellation } = imported.success
  const { declaredUnit, ...faces } = index
  const { sha256, producer } = await fingerprint(absolutePath)
  return Result.succeed({
    // The whole index, so a field the mesher adds reaches the study (the import report once did not).
    index: {
      ...faces,
      source: {
        kind: "step",
        path: absolutePath,
        sha256,
        units: "mm",
        ...(producer === null ? {} : { producer }),
        declaredUnit,
        ...(units === undefined ? {} : { readAs: units }),
      },
    },
    tessellation: packTessellation(tessellation),
  })
}
