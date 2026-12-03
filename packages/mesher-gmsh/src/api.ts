import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { Effect } from "effect"
import { IMPORT_JOB, MESH_JOB, mesherError, runHelper } from "./helper.ts"
import { ImportResponse, MeshResponse } from "./schema.ts"
import type {
  Box,
  ElementFace,
  FaceId,
  GeometryIndexRaw,
  MeshQuality,
  MeshRequest,
  MesherError,
  Tessellation,
  VolumeMesh,
} from "./types.ts"

interface Span {
  readonly offset: number
  readonly length: number
}

type TypedArrayCtor<T> = { new (buffer: ArrayBuffer): T; readonly BYTES_PER_ELEMENT: number }

/** Copy `span.length` elements starting at byte `span.offset` out of a helper's binary file. */
const slice = <T>(file: Buffer, span: Span, ctor: TypedArrayCtor<T>): T | undefined => {
  const start = file.byteOffset + span.offset
  const end = start + span.length * ctor.BYTES_PER_ELEMENT
  if (span.offset < 0 || span.length < 0 || end > file.byteOffset + file.byteLength)
    return undefined
  return new ctor(file.buffer.slice(start, end) as ArrayBuffer)
}

const readBinary = (path: string) =>
  Effect.tryPromise({
    try: () => readFile(path),
    catch: (error) =>
      mesherError(
        "ProtocolError",
        `Could not read the helper output ${path}: ${String(error)}`,
        "The work directory may have been removed while the helper ran; run the step again.",
      ),
  })

const truncated = (path: string) =>
  mesherError(
    "ProtocolError",
    `The helper output ${path} is shorter than its header says.`,
    "Run the step again; if it repeats, this is a bug.",
  )

/** Load a STEP file: the geometry index and a per-face display tessellation. */
export const importGeometry = (
  stepPath: string,
  workDir: string,
): Effect.Effect<{ index: GeometryIndexRaw; tessellation: Tessellation }, MesherError> =>
  Effect.gen(function* () {
    const response = yield* runHelper(
      IMPORT_JOB,
      { stepPath: resolve(stepPath), workDir: resolve(workDir) },
      ImportResponse,
    )
    const file = yield* readBinary(response.tessellation.path)
    const tessellation: Tessellation[number][] = []
    for (const face of response.tessellation.faces) {
      const positions = slice(
        file,
        { offset: face.positionsOffset, length: face.positionsLength },
        Float32Array,
      )
      const normals = slice(
        file,
        { offset: face.normalsOffset, length: face.normalsLength },
        Float32Array,
      )
      const indices = slice(
        file,
        { offset: face.indicesOffset, length: face.indicesLength },
        Uint32Array,
      )
      if (positions === undefined || normals === undefined || indices === undefined) {
        return yield* Effect.fail(truncated(response.tessellation.path))
      }
      tessellation.push({ faceId: face.faceId, positions, normals, indices })
    }
    return { index: response.index, tessellation }
  })

const validateRequest = (req: MeshRequest): MesherError | undefined => {
  const sizes = [req.globalSize, ...req.refinements.map((r) => r.size)]
  if (sizes.some((s) => !Number.isFinite(s) || s <= 0)) {
    return mesherError(
      "BadRequest",
      `Mesh sizes must be positive numbers of mm; got ${sizes.join(", ")}.`,
      "Pass sizes such as 2 (mm); use autoSize(bbox) for a default.",
    )
  }
  if (req.refinements.some((r) => r.faces.length === 0)) {
    return mesherError(
      "BadRequest",
      "A mesh refinement has no faces.",
      "Resolve the refinement target to at least one face before meshing.",
    )
  }
  return undefined
}

/** Mesh a STEP file with second-order tetrahedra (C3D10). FaceIds match `importGeometry`'s. */
export const mesh = (
  req: MeshRequest,
): Effect.Effect<{ mesh: VolumeMesh; quality: MeshQuality }, MesherError> =>
  Effect.gen(function* () {
    const invalid = validateRequest(req)
    if (invalid !== undefined) return yield* Effect.fail(invalid)
    const response = yield* runHelper(
      MESH_JOB,
      {
        stepPath: resolve(req.stepPath),
        workDir: resolve(req.workDir),
        globalSize: req.globalSize,
        refinements: req.refinements,
      },
      MeshResponse,
    )
    const file = yield* readBinary(response.path)
    const { layout } = response
    const nodes = slice(file, layout.nodes, Float64Array)
    const elements = slice(file, layout.elements, Uint32Array)
    const surfaceTriangles = slice(file, layout.surfaceTriangles, Uint32Array)
    const faceNodes = slice(file, layout.faceNodes, Uint32Array)
    const faceElementFacesFlat = slice(file, layout.faceElementFaces, Uint32Array)
    if (
      nodes === undefined ||
      elements === undefined ||
      surfaceTriangles === undefined ||
      faceNodes === undefined ||
      faceElementFacesFlat === undefined
    ) {
      return yield* Effect.fail(truncated(response.path))
    }
    const faceNodeSets: Record<FaceId, readonly number[]> = {}
    const faceElementFaces: Record<FaceId, readonly ElementFace[]> = {}
    for (const face of response.faces) {
      faceNodeSets[face.faceId] = Array.from(
        faceNodes.subarray(face.nodesStart, face.nodesStart + face.nodesLength),
      )
      const pairs: ElementFace[] = []
      for (let i = 0; i < face.elementFacesLength; i++) {
        const at = 2 * (face.elementFacesStart + i)
        pairs.push([faceElementFacesFlat[at] ?? 0, faceElementFacesFlat[at + 1] ?? 0])
      }
      faceElementFaces[face.faceId] = pairs
    }
    return {
      mesh: { nodes, elements, faceNodeSets, faceElementFaces, surfaceTriangles },
      quality: response.quality,
    }
  })

const AUTO_DIVISIONS = 40
const MIN_ELEMENTS_ACROSS = 2

/**
 * Default global mesh size: bounding-box diagonal / 40, reduced so that the smallest feature
 * (thinnest wall or smallest hole diameter, if known) gets at least two elements across.
 */
export const autoSize = (bbox: Box, smallestFeature?: number): number => {
  const diagonal = Math.hypot(
    bbox.max[0] - bbox.min[0],
    bbox.max[1] - bbox.min[1],
    bbox.max[2] - bbox.min[2],
  )
  const fromBox = diagonal / AUTO_DIVISIONS
  return smallestFeature === undefined || smallestFeature <= 0
    ? fromBox
    : Math.min(fromBox, smallestFeature / MIN_ELEMENTS_ACROSS)
}
