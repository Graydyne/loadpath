import {
  type Body,
  type BodyId,
  type FaceId,
  type LoadpathError,
  type Problem,
  type SuggestedFix,
  commandText,
  formatNumber,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import { bodyWords } from "./body-words"
import { itemLabel } from "./describe"
import { type LoadedGeometry, faceRefOf } from "./features"
import { facesPlace } from "./places"
import {
  type BodyMaterial,
  type Material,
  type Materials,
  type Member,
  type NonEmpty,
  type Study,
  type Target,
  itemsOf,
  loadedGeometry,
  targetFaces,
} from "./model"

/*
 * Bodies of an assembly (assemblies spec 01): their words, which faces make a whole body, and the
 * material each one has. A body's handle ("body2") and Gmsh tag ("b3") are for selectors and the
 * mesh; a person only ever reads its CAD name or these words.
 */

/** The bodies a set of faces covers whole, and the bodies it takes only part of. */
const bodiesOfFaces = (
  geometry: LoadedGeometry,
  faces: readonly FaceId[],
): { readonly whole: readonly Body[]; readonly partial: readonly Body[] } => {
  const picked = new Set(faces)
  const whole = geometry.index.bodies.filter((b) => b.faces.every((f) => picked.has(f)))
  // A face two touching bodies share belongs to both: picking a whole body picks it too.
  const covered = new Set(whole.flatMap((b) => b.faces))
  const partial = geometry.index.bodies.filter(
    (b) => !whole.includes(b) && b.faces.some((f) => picked.has(f) && !covered.has(f)),
  )
  return { whole, partial }
}

const bodyMember = (geometry: LoadedGeometry, body: Body): Member | null => {
  const refs = body.faces.flatMap((id) => {
    const face = geometry.faces.get(id)
    return face === undefined ? [] : [faceRefOf(face)]
  })
  const [first, ...rest] = refs
  return first === undefined
    ? null
    : { label: bodyWords(geometry, body.id), faces: [first, ...rest] }
}

/**
 * A resolved target as whole bodies: one member per body. Refused when it takes part of a body,
 * since a material belongs to a whole body.
 */
export const wholeBodies = (
  geometry: LoadedGeometry,
  target: Target,
  selector: string,
): Result.Result<Target, LoadpathError> => {
  const { whole, partial } = bodiesOfFaces(geometry, targetFaces(target))
  const [cut] = partial
  if (cut !== undefined) {
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `A material belongs to a whole body; ${selector} is part of ${bodyWords(geometry, cut.id)}.`,
        `Use "${cut.handle}" for the whole body.`,
      ),
    )
  }
  const members = whole.flatMap((b) => bodyMember(geometry, b) ?? [])
  const [first, ...rest] = members
  if (first === undefined) {
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `${selector} names no whole body.`,
        `Name bodies by handle ("body1"); geometry.query without a target lists them.`,
      ),
    )
  }
  const bodies: NonEmpty<Member> = [first, ...rest]
  return Result.succeed({ ...target, members: bodies })
}

/** Whether a body is one of a target's members (it covers the body's every face). */
const holds = (target: Target, body: Body): boolean => {
  if (target.status === "lost") return false
  const faces = new Set(targetFaces(target))
  return body.faces.every((f) => faces.has(f))
}

/**
 * `materials` with `material` given to the bodies of `target`. A body keeps one material: it
 * leaves any entry it was in, and an entry left without bodies goes.
 */
export const withBodyMaterial = (
  geometry: LoadedGeometry,
  materials: Materials,
  target: Target,
  material: Material,
): Materials => {
  const taken = geometry.index.bodies.filter((b) => holds(target, b))
  const takenFaces = new Set(taken.flatMap((b) => b.faces))
  const others = materials.bodies.flatMap((entry): BodyMaterial[] => {
    const kept = entry.target.members.filter((m) => !m.faces.every((f) => takenFaces.has(f.id)))
    const [first, ...rest] = kept
    return first === undefined
      ? []
      : [{ ...entry, target: { ...entry.target, members: [first, ...rest] } }]
  })
  return { ...materials, bodies: [...others, { target, material }] }
}

/** The one lookup every layer uses: a body's own material, else the default, else none. */
export const materialOfBody = (study: Study, id: BodyId): Material | null => {
  const geometry = loadedGeometry(study)
  const body = geometry?.index.bodies.find((b) => b.id === id)
  const own =
    body === undefined ? undefined : study.materials.bodies.find((e) => holds(e.target, body))
  return own?.material ?? study.materials.default
}

/** Each body of the part with its material, in the geometry's body order. */
export const bodyMaterials = (
  study: Study,
  geometry: LoadedGeometry,
): readonly { readonly body: Body; readonly material: Material | null }[] =>
  geometry.index.bodies.map((body) => ({ body, material: materialOfBody(study, body.id) }))

/**
 * The study's material when it has one for every body alike (no body has its own), else null.
 * For what is one material for the whole part: the intent line, a request's expected material.
 */
export const soleMaterial = (study: Study): Material | null =>
  study.materials.bodies.length === 0 ? study.materials.default : null

const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`

/**
 * A body without a material, when others have one (no material at all is NoMaterial): the run
 * cannot give it stiffness or strength.
 */
export const bodyMaterialChecks = (study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return []
  return bodyMaterials(study, geometry).flatMap(({ body, material }): Problem[] => {
    if (material !== null) return []
    const command: SuggestedFix = {
      cmd: "material.assign",
      material: "steel-1020-hr",
      target: body.handle,
    }
    return [
      {
        code: "NoBodyMaterial",
        severity: "error",
        message: `${capital(bodyWords(geometry, body.id))} has no material.`,
        fix: `Give it one, e.g. ${commandText(command)}, or set one for every body without its own by leaving out the target.`,
        faces: [...body.faces],
        command,
      },
    ]
  })
}

/**
 * Bodies that share volume: import keeps them apart instead of fusing them, so the run would
 * solve two parts in one place. Refused until the CAD is fixed (connections, spec 02, will offer
 * a press fit or a bond for the overlaps they can explain).
 */
export const overlapChecks = (study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return []
  return geometry.index.overlaps.map((o): Problem => {
    const a = geometry.index.bodies.find((b) => b.id === o.a)
    const b = geometry.index.bodies.find((x) => x.id === o.b)
    return {
      code: "BodiesOverlap",
      severity: "error",
      message: `${capital(bodyWords(geometry, o.a))} and ${bodyWords(geometry, o.b)} share ${formatNumber(o.volume, 3)} mm³: the CAD has two parts in one place, and Loadpath does not fuse them.`,
      fix: "Fix the CAD so the parts only touch (bodies that touch are bonded where they touch), then import it again.",
      faces: [...(a?.faces ?? []), ...(b?.faces ?? [])],
    }
  })
}

/**
 * A load on a face two bodies share: it is inside the part, where nothing can push on it.
 */
export const interfaceLoadChecks = (study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null || geometry.index.bodies.length < 2) return []
  const owners = new Map<FaceId, number>()
  for (const b of geometry.index.bodies)
    for (const f of b.faces) owners.set(f, (owners.get(f) ?? 0) + 1)
  return itemsOf(study, "load").flatMap((load): Problem[] => {
    if (load.suppressed || load.target === null) return []
    const inside = targetFaces(load.target).filter((f) => (owners.get(f) ?? 0) > 1)
    if (inside.length === 0) return []
    return [
      {
        code: "LoadOnInterface",
        severity: "error",
        message: `${itemLabel(load)} is on ${facesPlace(geometry.places, inside)}, where two bodies meet inside the part: nothing outside can push on it.`,
        fix: "Put the load on an outer face of the body it acts on.",
        items: [load.id],
        faces: inside,
      },
    ]
  })
}

/** Every material the study names: the default (when set), then each body's own. */
export const studyMaterials = (study: Study): readonly Material[] => [
  ...(study.materials.default === null ? [] : [study.materials.default]),
  ...study.materials.bodies.map((e) => e.material),
]
