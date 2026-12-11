import {
  type FaceId,
  type ItemId,
  type LoadpathError,
  type SupportKind,
  loadpathError,
  nonlinearOf,
} from "@loadpath/contracts"
import {
  type PatchImprint,
  type PatchRegion,
  type Refinement,
  type VolumeMesh,
  autoMesh,
} from "@loadpath/mesher-gmsh"
import type { Load, SolveRequest, SolveTemperature, Support, Tie } from "@loadpath/solver-calculix"
import {
  type LoadedGeometry,
  type LoadItem,
  type Study,
  type SupportItem,
  type Target,
  type TiedPair,
  itemsOf,
  loadedGeometry,
  CONTACT_STUDY,
  connectionsOf,
  placedPatchOf,
  targetFaces,
  tiedPairs,
} from "@loadpath/study"
import type { ReadyStudy } from "@loadpath/session-core"
import { Result } from "effect"
import { type MeshMaterials, meshMaterials, solverMaterials } from "./body-materials.ts"
import { MAX_INCREMENT, controlsOf } from "./nonlinear.ts"
import { type ContactInterface, type FreePair, separateBodies } from "./interfaces.ts"
import { requestLoad } from "./request/loads.ts"
import { collect } from "./request/mesh-sets.ts"
import { SUPPORT_REQUEST } from "./request/supports.ts"
import {
  type ConnectorSource,
  connectorBoundaries,
  connectorPatches,
  connectorRequest,
} from "./connectors/connectors.ts"
import type { BoundaryFaces } from "./singularity.ts"

export { type ReadyStudy } from "@loadpath/session-core"

export interface MeshPlan {
  /** Global element size, mm. */
  readonly globalSize: number
  readonly refinements: readonly Refinement[]
  /** Patches of active supports and loads, each once, for the mesher to imprint. */
  readonly patches: readonly PatchImprint[]
}

/** A patch target as the mesher imprints it; its key names its region in the mesh. */
const imprintOf = (target: Target | null, geometry: LoadedGeometry): PatchImprint | null => {
  const placed = target === null ? null : placedPatchOf(target, geometry)
  if (placed === null) return null
  const { host, frame, center, shape } = placed
  const fields = { face: host.id, center, u: frame.u, v: frame.v, normal: frame.normal, shape }
  return { key: JSON.stringify([host.id, center, shape]), ...fields }
}

/** The study's patches, each once: two items on the same patch share its region. */
const patchesOf = (study: Study, geometry: LoadedGeometry): readonly PatchImprint[] => {
  const targets = [
    ...itemsOf(study, "support"),
    ...itemsOf(study, "load"),
    ...itemsOf(study, "thermal"),
  ]
    .filter((i) => !i.suppressed)
    .map((i) => imprintOf(i.target, geometry))
  const byKey = new Map(targets.flatMap((p) => (p === null ? [] : [[p.key, p] as const])))
  return [...byKey.values()]
}

/**
 * Global size and refinements from the study's mesh setting (a preset gets `autoMesh`'s size and its
 * refinement of small holes and fillets), plus the study's own mesh.refine items.
 */
export const meshPlan = ({ study, geometry }: Pick<ReadyStudy, "study" | "geometry">): MeshPlan => {
  const size = study.mesh.size
  const base =
    size.preset === null
      ? { globalSize: size.size.value, refinements: [] }
      : autoMesh(geometry.index, size.preset)
  const refinements = itemsOf(study, "refine")
    .filter((r) => !r.suppressed)
    .map((r): Refinement => {
      const local = r.command.size.value
      return r.target === null
        ? {
            by: "around",
            around: { center: r.command.around.center, radius: r.command.around.radius.value },
            size: local,
          }
        : { by: "faces", faces: [...targetFaces(r.target)], size: local }
    })
  return {
    globalSize: base.globalSize,
    refinements: [...base.refinements, ...refinements],
    patches: [...patchesOf(study, geometry), ...connectorPatches(study, geometry)],
  }
}

/** A solver request plus, for each solver support, the study item it came from. */
export interface MappedRequest {
  readonly request: SolveRequest
  readonly reactionOwners: readonly ItemId[]
  /** Each element's material, for judging stress by its own body's yield. */
  readonly materials: MeshMaterials
  /** Per solver tie, in order, the bonded pair it ties. */
  readonly ties: readonly TiedPair[]
  /** The mesh the request is on: the meshed one with free and contact pairs unzipped. */
  readonly mesh: VolumeMesh
  /** Free pairs that were unzipped, to measure their overlap after loading. */
  readonly free: readonly FreePair[]
  /** Per solver contact pair, in order, the connection it comes from. */
  readonly contacts: readonly ContactInterface[]
  /** Per solver connector, in order, the item and row it reads back as. */
  readonly connectors: readonly ConnectorSource[]
}

/** The support's faces as solver supports: one per hole for a pin, one per normal for sliding. */
const supportsOf = (
  item: SupportItem,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
): Result.Result<Support[], LoadpathError> =>
  SUPPORT_REQUEST[item.command.kind](item, { geometry, mesh })

const loadsOf = (
  item: LoadItem,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
): Result.Result<Load[], LoadpathError> => requestLoad(item.command, item, { geometry, mesh })

/**
 * The mesh as an item sees it: for a patch target, its host face's nodes and element faces are
 * the patch's region alone, so supports and loads map onto the patch exactly as onto a face.
 */
export const meshFor = (
  target: Target | null,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
  patches: Readonly<Record<string, PatchRegion>>,
): Result.Result<VolumeMesh, LoadpathError> => {
  const imprint = imprintOf(target, geometry)
  if (imprint === null) return Result.succeed(mesh)
  const region = patches[imprint.key]
  if (region === undefined)
    return Result.fail(
      loadpathError(
        "MeshFaceMissing",
        "The mesh has no elements on a patch, so the support or load on it cannot be applied.",
        "Run again: the patch changed after the part was meshed.",
      ),
    )
  return Result.succeed({
    ...mesh,
    faceNodeSets: { ...mesh.faceNodeSets, [imprint.face]: region.nodes },
    faceElementFaces: { ...mesh.faceElementFaces, [imprint.face]: region.elementFaces },
  })
}

/** Room temperature: a uniform temperature load's stress-free state when it names none. */
const ROOM = 20

/**
 * The study's uniform temperature load as the static step's temperature field: stress-free at
 * its reference (20 °C unless it says), or at `reference` when given (a thermal stress study's
 * own). Null when the study has none.
 */
export const uniformTemperature = (study: Study, reference?: number): SolveTemperature | null => {
  const load = itemsOf(study, "load").find((i) => !i.suppressed && i.command.kind === "temperature")
  if (load === undefined || load.command.kind !== "temperature") return null
  const c = load.command
  return { reference: c.reference?.value ?? reference ?? ROOM, uniform: c.value.value }
}

/** Map the study's active supports and loads onto a mesh of its geometry. */
export const solveRequest = (
  ready: ReadyStudy,
  meshed: VolumeMesh,
  workDir: string,
  patches: Readonly<Record<string, PatchRegion>>,
  /** A nonlinear study's largest increment: MAX_INCREMENT, halved for the increment-size check. */
  maxIncrement = MAX_INCREMENT,
): Result.Result<MappedRequest, LoadpathError> => {
  const { study, geometry } = ready
  const nonlinear = nonlinearOf(study.analysis)
  // Free and contact pairs get their own nodes first; every item then maps onto that mesh.
  const separated = separateBodies(study, geometry, meshed)
  const { mesh } = separated
  const materials = meshMaterials(ready, mesh.bodies)
  if (Result.isFailure(materials)) return Result.fail(materials.failure)
  const supports: Support[] = []
  const reactionOwners: ItemId[] = []
  for (const item of itemsOf(study, "support")) {
    if (item.suppressed) continue
    const mapped = Result.flatMap(meshFor(item.target, geometry, mesh, patches), (m) =>
      supportsOf(item, geometry, m),
    )
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    for (const support of mapped.success) {
      supports.push(support)
      reactionOwners.push(item.id)
    }
  }
  const loads: Load[] = []
  for (const item of itemsOf(study, "load")) {
    if (item.suppressed) continue
    const mapped = Result.flatMap(meshFor(item.target, geometry, mesh, patches), (m) =>
      loadsOf(item, geometry, m),
    )
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    for (const x of mapped.success) loads.push(x)
  }
  const pairs = tiedPairs(study, geometry)
  const ties: Tie[] = []
  for (const pair of pairs) {
    const [a, b] = [
      collect(pair.faces[0], mesh.faceElementFaces),
      collect(pair.faces[1], mesh.faceElementFaces),
    ]
    if (Result.isFailure(a)) return Result.fail(a.failure)
    if (Result.isFailure(b)) return Result.fail(b.failure)
    ties.push({ sides: [a.success, b.success], gap: pair.gap })
  }
  const connectors = connectorRequest(study, geometry, mesh, patches)
  if (Result.isFailure(connectors)) return Result.fail(connectors.failure)
  const temperature = uniformTemperature(study)
  return Result.succeed({
    request: {
      ...(temperature === null ? {} : { temperature }),
      mesh: { nodes: mesh.nodes, elements: mesh.elements },
      materials: solverMaterials(materials.success, nonlinear?.plasticity === true),
      ...(nonlinear === null ? {} : { nonlinear: controlsOf(nonlinear, maxIncrement) }),
      supports,
      loads,
      ties,
      contacts: separated.contacts.map((c) => c.pair),
      connectors: connectors.success.map((c) => c.connector),
      workDir,
    },
    mesh,
    reactionOwners,
    materials: materials.success,
    ties: pairs,
    free: separated.free,
    contacts: separated.contacts,
    connectors: connectors.success,
  })
}

/**
 * Faces held by active supports, and faces carrying active loads (singularity boundaries). A
 * patch's boundary is its outline inside its face, not the face's edges: patches are listed
 * apart, and their faces are not in `supported` or `loaded` for them.
 */
export const boundaryFaces = (study: Study): BoundaryFaces => {
  const geometry = loadedGeometry(study)
  const active = [...itemsOf(study, "support"), ...itemsOf(study, "load")].filter(
    (i) => !i.suppressed,
  )
  const patchOf = (target: Target | null) =>
    target === null || geometry === null ? null : placedPatchOf(target, geometry)
  const whole = (i: SupportItem | LoadItem): readonly FaceId[] =>
    i.target === null || patchOf(i.target) !== null ? [] : [...targetFaces(i.target)]
  const supported = new Map<FaceId, SupportKind>()
  for (const i of active)
    if (i.kind === "support")
      for (const face of whole(i))
        // A face two supports hold is held rigidly if either is fixed.
        if (supported.get(face) !== "fixed") supported.set(face, i.command.kind)
  return {
    supported,
    loaded: new Set(active.flatMap((i) => (i.kind === "load" ? whole(i) : []))),
    tied: new Set(
      geometry === null
        ? []
        : tiedPairs(study, geometry).flatMap((t) => [...t.faces[0], ...t.faces[1]]),
    ),
    contact: new Set(
      geometry === null
        ? []
        : connectionsOf(study, geometry).flatMap((c) =>
            c.kind !== null && CONTACT_STUDY[c.kind].oneSided
              ? [...c.interface.faces[0], ...c.interface.faces[1]]
              : [],
          ),
    ),
    patches: active.flatMap((i): BoundaryFaces["patches"] => {
      const placed = patchOf(i.target)
      if (placed === null) return []
      return i.kind === "support"
        ? [{ kind: "support", support: i.command.kind, placed }]
        : [{ kind: "load", placed }]
    }),
    connectors: geometry === null ? [] : connectorBoundaries(study, geometry),
  }
}
