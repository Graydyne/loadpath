import type { Vec3 } from "@loadpath/contracts"
import { type PartPlaces, placesOf } from "@loadpath/study"
import { partDisplayName, type PartName } from "./format"
import type {
  FaceId,
  FaceInfo,
  LoadAddSchema,
  MeshRefineSchema,
  SupportAddSchema,
  ThermalAddSchema,
} from "@loadpath/contracts"
import { ANALYSIS_TITLE, formatCount, formatNumber, formatVector } from "@loadpath/contracts"
import type { ItemSnapshot, StudySnapshot } from "../protocol/snapshot"

/*
 * Typed views over the snapshot for the tree, inspector and viewport. The snapshot keeps each
 * item's creating command as JSON; these narrow it so a support's command is a support.add.
 */

export type SupportAddJson = typeof SupportAddSchema.Encoded
export type LoadAddJson = typeof LoadAddSchema.Encoded
export type MeshRefineJson = typeof MeshRefineSchema.Encoded
export type ThermalAddJson = typeof ThermalAddSchema.Encoded

export type SupportView = ItemSnapshot & {
  readonly kind: "support"
  readonly command: SupportAddJson
}
export type LoadView = ItemSnapshot & { readonly kind: "load"; readonly command: LoadAddJson }
export type RefineView = ItemSnapshot & {
  readonly kind: "refine"
  readonly command: MeshRefineJson
}
/** A heat boundary: a temperature, convection, heat flux, heat power or radiation. */
export type ThermalView = ItemSnapshot & {
  readonly kind: "thermal"
  readonly command: ThermalAddJson
}

export type ItemView = SupportView | LoadView | RefineView | ThermalView

export function itemView(item: ItemSnapshot): ItemView | null {
  const c = item.command
  if (item.kind === "support" && c.cmd === "support.add")
    return { ...item, kind: "support", command: c }
  if (item.kind === "load" && c.cmd === "load.add") return { ...item, kind: "load", command: c }
  if (item.kind === "refine" && c.cmd === "mesh.refine")
    return { ...item, kind: "refine", command: c }
  if (item.kind === "thermal" && c.cmd === "thermal.add")
    return { ...item, kind: "thermal", command: c }
  return null
}

/** The supports, loads and refinements of a snapshot, or of a proposal (its ghosts). */
type HasItems = Pick<StudySnapshot, "items">

const views = (snap: HasItems): ItemView[] =>
  snap.items.flatMap((i) => {
    const v = itemView(i)
    return v === null ? [] : [v]
  })

export const supportsOf = (snap: HasItems): SupportView[] =>
  views(snap).filter((v): v is SupportView => v.kind === "support")
export const loadsOf = (snap: HasItems): LoadView[] =>
  views(snap).filter((v): v is LoadView => v.kind === "load")
export const refinementsOf = (snap: StudySnapshot): RefineView[] =>
  views(snap).filter((v): v is RefineView => v.kind === "refine")
export const thermalsOf = (snap: HasItems): ThermalView[] =>
  views(snap).filter((v): v is ThermalView => v.kind === "thermal")
export const findItem = (snap: Pick<StudySnapshot, "items">, id: string): ItemView | null => {
  const item = snap.items.find((i) => i.id === id)
  return item === undefined ? null : itemView(item)
}

/** "−Z", "normal to face", "(0, −0.6, −0.8)". */
export function directionText(
  d:
    | string
    | readonly number[]
    | { readonly normal: unknown; readonly reverse?: boolean }
    | { readonly along: unknown; readonly reverse?: boolean }
    | undefined,
): string {
  if (d === undefined) return ""
  if (typeof d === "string") return d.replace("-", "−")
  if (!("reverse" in d || "normal" in d || "along" in d)) return formatVector(d)
  // Taken from the part: the item's sentence names the face; a row says only how.
  const back = "reverse" in d && d.reverse === true
  if ("normal" in d) return back ? "normal, out of the part" : "normal, into the part"
  return back ? "along, reversed" : "along"
}

/** The part as people read it ("l-bracket.step", never a URI): see `partDisplayName`. */
export function geometryPart(snap: StudySnapshot | null): PartName | null {
  const g = snap?.geometry
  if (g === undefined || g.status === "none") return null
  return partDisplayName(g.path)
}

/** The part's name: "l-bracket.step", or "l-bracket" for a part a CAD link generated. */
export const geometryName = (snap: StudySnapshot | null): string | null =>
  geometryPart(snap)?.name ?? null

/** The study's name, else its type's: "Thermal study". */
export const studyName = (snap: StudySnapshot): string =>
  snap.name ?? `${ANALYSIS_TITLE[snap.analysis.type]} study`

/** A name the selection box can offer: a derived feature, a named set, or one of its members. */
export interface GeometryName {
  readonly name: string
  readonly faces: readonly FaceId[]
  readonly source: "feature" | "selection" | "member"
  readonly detail: string
}

/**
 * Every name that resolves on the server: derived features (hole1, face.top), named sets
 * (holes.mount), all their members (holes.mount[*]) and each member (holes.mount[0]).
 */
export function geometryNames(snap: StudySnapshot): GeometryName[] {
  const out: GeometryName[] = []
  const g = snap.geometry
  if (g.status === "loaded") {
    for (const f of g.features) {
      out.push({
        name: f.name,
        faces: f.faces,
        source: "feature",
        detail:
          f.kind === "planar"
            ? `plane · ${formatCount(f.area)} mm²`
            : `${f.kind} ⌀${formatNumber(f.diameter, 3)} mm`,
      })
    }
  }
  for (const s of snap.selections) {
    const faces = [...new Set(s.members.flatMap((m) => m.faces))] as FaceId[]
    out.push({
      name: s.name,
      faces,
      source: "selection",
      detail: `named set · ${s.members.length} ${s.members.length === 1 ? "member" : "members"}`,
    })
    if (s.members.length > 1) {
      out.push({ name: `${s.name}[*]`, faces, source: "member", detail: "every member" })
      s.members.forEach((m, i) =>
        out.push({
          name: `${s.name}[${i}]`,
          faces: m.faces as FaceId[],
          source: "member",
          detail: m.label,
        }),
      )
    }
  }
  return out
}

/** One part's place words, kept while the same part is loaded (they cost a pass over its faces). */
let placesCache: { readonly sha: string; readonly places: PartPlaces } | null = null

/** Words for the loaded part's faces, as the session says them; null without a part. */
export function partPlaces(snap: StudySnapshot | null): PartPlaces | null {
  const g = snap?.geometry
  if (g?.status !== "loaded") return null
  if (placesCache?.sha !== g.sha256)
    placesCache = { sha: g.sha256, places: placesOf(g.faces, g.features, g.bbox) }
  return placesCache.places
}

/** Face info by id, for hover labels and selection details. */
export function faceInfoMap(snap: StudySnapshot | null): ReadonlyMap<string, FaceInfo> {
  const g = snap?.geometry
  return new Map(g?.status === "loaded" ? g.faces.map((f) => [f.id, f]) : [])
}

/** The middle of some faces, where the view turns to show them; null when it knows none of them. */
export function faceCentre(snap: StudySnapshot | null, faces: readonly string[]): Vec3 | null {
  const info = faceInfoMap(snap)
  const at = faces.flatMap((id) => {
    const face = info.get(id)
    return face === undefined ? [] : [face.centroid]
  })
  if (at.length === 0) return null
  const mean = (axis: 0 | 1 | 2) => at.reduce((sum, c) => sum + c[axis], 0) / at.length
  return [mean(0), mean(1), mean(2)]
}

/** The tree's warning for an item whose faces moved or vanished after a geometry change. */
export function targetWarning(item: ItemSnapshot): string | null {
  if (item.status === "lost")
    return item.review
      ? `Was on ${item.review.was}, which the changed part no longer has. Edit to pick again.`
      : "Lost its faces after the part changed. Edit to pick again."
  if (item.status === "needs-confirmation")
    return item.review
      ? `Was on ${item.review.was}. Confirm where it is on the changed part.`
      : "Re-matched after the part changed. Confirm its faces."
  if (item.status !== null && item.faces.length === 0)
    return "Points at no faces. Edit to pick again."
  return null
}

/** A reaction row's name: the fixture's tree label ("Fixed-1"), else what the summary calls it. */
export const reactionName = (
  snap: { readonly items: readonly { readonly id: string; readonly label: string }[] },
  r: { readonly itemId: string; readonly name: string },
): string => snap.items.find((i) => i.id === r.itemId)?.label ?? r.name
