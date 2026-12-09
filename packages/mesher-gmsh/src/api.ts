import { readFile, stat } from "node:fs/promises"
import { resolve } from "node:path"
import { type HealedRepair, type LengthUnit, withFingerprint } from "@loadpath/contracts"
import { ToolMemory, type ToolServices } from "@loadpath/tools"
import { Effect } from "effect"
import {
  ELEMENTS_PER_CELL,
  estimateMesh,
  meshLimits,
  meshTooLarge,
  scaledSizing,
} from "./estimate.ts"
import { meshMemory } from "./memory.ts"
import { HEAL_JOB, MESH_JOB, VERSIONS_JOB, importJob, mesherError, runHelper } from "./helper.ts"
import {
  HealResponse,
  ImportResponse,
  MeshResponse,
  type MesherVersions,
  MesherVersionsSchema,
} from "./schema.ts"
import type {
  ElementFace,
  FaceId,
  GeometryIndexRaw,
  MeshQuality,
  MeshRequest,
  PatchRegion,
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
  // A copy into a buffer of its own: the file's may be shared, and a view needs the alignment.
  const bytes = new Uint8Array(end - start)
  bytes.set(file.subarray(span.offset, span.offset + bytes.length))
  return new ctor(bytes.buffer)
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

/** A request's `units`, only when one was asked: the helper reads the declared unit otherwise. */
const readAs = (units: LengthUnit | undefined) => (units === undefined ? {} : { units })

/**
 * Load a STEP file: the geometry index (with the length unit the file declares) and a per-face
 * display tessellation. `units` reads its lengths in that unit instead of the declared one.
 */
export const importGeometry = (
  stepPath: string,
  workDir: string,
  units?: LengthUnit,
): Effect.Effect<
  { index: GeometryIndexRaw; tessellation: Tessellation },
  MesherError,
  ToolServices
> =>
  Effect.gen(function* () {
    const bytes = yield* Effect.promise(() =>
      stat(stepPath).then(
        (s) => s.size,
        () => 0,
      ),
    )
    const response = yield* runHelper(
      importJob(bytes),
      { stepPath: resolve(stepPath), workDir: resolve(workDir), ...readAs(units) },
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
    const { bodies, faces, edges, report, declaredUnit, overlaps } = response.index
    return {
      index: { bodies, faces: faces.map(withFingerprint), edges, report, declaredUnit, overlaps },
      tessellation,
    }
  })

/**
 * Heal a STEP file within `tolerance` mm (OpenCASCADE shape healing: sewing, small edges and faces,
 * degenerate edges) and write the result to `outPath`. Refused (HealFailed) unless the result is a
 * watertight solid whose volume moved by at most 1 %. Import `outPath` to use it: it is written in
 * mm, so a file read with `units` needs none once healed.
 */
export const healGeometry = (
  stepPath: string,
  outPath: string,
  tolerance: number,
  units?: LengthUnit,
): Effect.Effect<HealedRepair, MesherError, ToolServices> =>
  Effect.gen(function* () {
    if (!(tolerance > 0)) {
      return yield* Effect.fail(
        mesherError("BadRequest", "The healing tolerance must be positive.", "Pass mm, e.g. 0.01."),
      )
    }
    const healed = yield* runHelper(
      HEAL_JOB,
      { stepPath: resolve(stepPath), outPath: resolve(outPath), tolerance, ...readAs(units) },
      HealResponse,
    )
    return {
      kind: "healed",
      tolerance: healed.tolerance,
      before: healed.before,
      after: healed.after,
      volumeBefore: healed.volumeBefore,
      volumeAfter: healed.volumeAfter,
    }
  })

/** Where one face's or patch's entries sit in the helper's face arrays. */
interface RegionSpan {
  readonly nodesStart: number
  readonly nodesLength: number
  readonly elementFacesStart: number
  readonly elementFacesLength: number
}

const validateRequest = (req: MeshRequest): MesherError | undefined => {
  const sizes = [req.globalSize, ...req.refinements.map((r) => r.size)]
  if (sizes.some((s) => !Number.isFinite(s) || s <= 0)) {
    return mesherError(
      "BadRequest",
      `Mesh sizes must be positive numbers of mm; got ${sizes.join(", ")}.`,
      "Pass sizes such as 2 (mm); use autoMesh(part, 'auto') for a default.",
    )
  }
  if (req.refinements.some((r) => r.by === "faces" && r.faces.length === 0)) {
    return mesherError(
      "BadRequest",
      "A mesh refinement has no faces.",
      "Resolve the refinement target to at least one face before meshing.",
    )
  }
  if (req.refinements.some((r) => r.by === "around" && !(r.around.radius > 0))) {
    return mesherError(
      "BadRequest",
      "A ball refinement needs a positive radius.",
      'Give the ball a radius in mm, e.g. {"around": {"center": [0, 0, 0], "radius": "5 mm"}}.',
    )
  }
  return undefined
}

/** The Gmsh and OpenCASCADE releases the helpers run with, without meshing anything. */
export const mesherVersions: Effect.Effect<MesherVersions, MesherError, ToolServices> = runHelper(
  VERSIONS_JOB,
  {},
  MesherVersionsSchema,
)

/** Mesh a STEP file with second-order tetrahedra (C3D10). FaceIds match `importGeometry`'s. */
export const mesh = (
  req: MeshRequest,
): Effect.Effect<
  {
    mesh: VolumeMesh
    quality: MeshQuality
    versions: MesherVersions
    /** Each element's minimum SICN, in `mesh.elements` order (1 ideal, ≤ 0 inverted). */
    elementQuality: Float32Array
    /** Each patch's region in the mesh, by its key (none when the request had no patches). */
    patches: Readonly<Record<string, PatchRegion>>
    /** The curvature floor it was made with: pass it back to make a study's meshes alike. */
    curvatureFloor: number
  },
  MesherError,
  ToolServices
> =>
  Effect.gen(function* () {
    const invalid = validateRequest(req)
    if (invalid !== undefined) return yield* Effect.fail(invalid)
    const machine = (yield* ToolMemory).limitBytes()
    const sizing = scaledSizing(req)
    if (req.part !== undefined) {
      const refused = meshTooLarge(req.part, sizing, machine)
      if (refused !== null) return yield* Effect.fail(refused)
    }
    const estimate = req.part === undefined ? null : estimateMesh(req.part, sizing)
    const limits = meshLimits(estimate, machine)
    // Meshes in other tabs hold their share of memory: wait for room for this one's estimate.
    const response = yield* meshMemory.withBytes(estimate?.bytes ?? limits.memoryLimitBytes)(
      runHelper(
        MESH_JOB,
        {
          stepPath: resolve(req.stepPath),
          ...readAs(req.units),
          workDir: resolve(req.workDir),
          globalSize: req.globalSize,
          refinements: req.refinements,
          patches: req.patches ?? [],
          maxElements: limits.maxElements,
          elementsPerCell: ELEMENTS_PER_CELL,
          ...(req.sizeFactor === undefined ? {} : { sizeFactor: req.sizeFactor }),
          ...(req.sizeBall === undefined ? {} : { sizeBall: req.sizeBall }),
          ...(req.curvatureFloor === undefined ? {} : { curvatureFloor: req.curvatureFloor }),
        },
        MeshResponse,
        limits.memoryLimitBytes,
      ),
    )
    const file = yield* readBinary(response.path)
    const { layout } = response
    const nodes = slice(file, layout.nodes, Float64Array)
    const elements = slice(file, layout.elements, Uint32Array)
    const surfaceTriangles = slice(file, layout.surfaceTriangles, Uint32Array)
    const faceNodes = slice(file, layout.faceNodes, Uint32Array)
    const faceElementFacesFlat = slice(file, layout.faceElementFaces, Uint32Array)
    const elementQuality = slice(file, layout.elementQuality, Float32Array)
    if (
      nodes === undefined ||
      elements === undefined ||
      surfaceTriangles === undefined ||
      faceNodes === undefined ||
      faceElementFacesFlat === undefined ||
      elementQuality === undefined
    ) {
      return yield* Effect.fail(truncated(response.path))
    }
    const faceNodeSets: Record<FaceId, readonly number[]> = {}
    const faceElementFaces: Record<FaceId, readonly ElementFace[]> = {}
    const regionOf = (span: RegionSpan): PatchRegion => {
      const pairs: ElementFace[] = []
      for (let i = 0; i < span.elementFacesLength; i++) {
        const at = 2 * (span.elementFacesStart + i)
        pairs.push([faceElementFacesFlat[at] ?? 0, faceElementFacesFlat[at + 1] ?? 0])
      }
      const spanNodes = Array.from(
        faceNodes.subarray(span.nodesStart, span.nodesStart + span.nodesLength),
      )
      return { nodes: spanNodes, elementFaces: pairs }
    }
    for (const face of response.faces) {
      const region = regionOf(face)
      faceNodeSets[face.faceId] = region.nodes
      faceElementFaces[face.faceId] = region.elementFaces
    }
    const patches = Object.fromEntries(response.patches.map((p) => [p.key, regionOf(p)]))
    const elementCount = elements.length / 10
    const elementBody =
      layout.elementBody === undefined
        ? new Uint16Array(elementCount)
        : slice(file, layout.elementBody, Uint16Array)
    if (
      elementBody === undefined ||
      elementBody.length !== elementCount ||
      elementBody.some((b) => b >= response.bodies.length)
    ) {
      return yield* Effect.fail(truncated(response.path))
    }
    const bodies = { ids: response.bodies, elementBody, interfaceSides: response.interfaceSides }
    return {
      mesh: { nodes, elements, faceNodeSets, faceElementFaces, surfaceTriangles, bodies },
      quality: { ...response.quality, surfaceFixes: response.surfaceFixes },
      versions: response.versions,
      elementQuality,
      patches,
      curvatureFloor: response.curvatureFloor,
    }
  })
