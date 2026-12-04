import { type PartPlaces, placesOf } from "@loadpath/study"
import { partDisplayName, type PartName } from "./format"
import type {
  FaceId,
  FaceInfo,
  LoadAddSchema,
  MeshRefineSchema,
  SupportAddSchema,
} from "@loadpath/contracts"
import { formatCount, formatNumber, formatVector } from "@loadpath/contracts"
import type { ItemSnapshot, StudySnapshot } from "../protocol/snapshot"

/*
 * Typed views over the snapshot for the tree, inspector and viewport. The snapshot keeps each
 * item's creating command as JSON; these narrow it so a support's command is a support.add.
 */

export type SupportAddJson = typeof SupportAddSchema.Encoded
export type LoadAddJson = typeof LoadAddSchema.Encoded
export type MeshRefineJson = typeof MeshRefineSchema.Encoded

export type SupportView = ItemSnapshot & {
  readonly kind: "support"
  readonly command: SupportAddJson
}
export type LoadView = ItemSnapshot & { readonly kind: "load"; readonly command: LoadAddJson }
export type RefineView = ItemSnapshot & {
  readonly kind: "refine"
  readonly command: MeshRefineJson
}
export type ItemView = SupportView | LoadView | RefineView

export function itemView(item: ItemSnapshot): ItemView | null {
  const c = item.command
  if (item.kind === "support" && c.cmd === "support.add")
    return { ...item, kind: "support", command: c }
  if (item.kind === "load" && c.cmd === "load.add") return { ...item, kind: "load", command: c }
  if (item.kind === "refine" && c.cmd === "mesh.refine")
    return { ...item, kind: "refine", command: c }
  return null
}

const views = (snap: StudySnapshot): ItemView[] =>
  snap.items.flatMap((i) => {
    const v = itemView(i)
    return v === null ? [] : [v]
  })

export const supportsOf = (snap: StudySnapshot): SupportView[] =>
  views(snap).filter((v): v is SupportView => v.kind === "support")
export const loadsOf = (snap: StudySnapshot): LoadView[] =>
  views(snap).filter((v): v is LoadView => v.kind === "load")
export const refinementsOf = (snap: StudySnapshot): RefineView[] =>
  views(snap).filter((v): v is RefineView => v.kind === "refine")
export const findItem = (snap: Pick<StudySnapshot, "items">, id: string): ItemView | null => {
  const item = snap.items.find((i) => i.id === id)
  return item === undefined ? null : itemView(item)
}

/** "−Z", "normal to face", "(0, −0.6, −0.8)". */
export function directionText(d: string | readonly number[] | undefined): string {
  if (d === undefined) return ""
  if (typeof d !== "string") return formatVector(d)
  return d.replace("-", "−")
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

export const studyName = (snap: StudySnapshot): string => snap.name ?? "Static study"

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

/** Mass of the part with its material, kg; null without geometry or material. */
export function massKg(snap: StudySnapshot): number | null {
  const g = snap.geometry
  if (g.status !== "loaded" || snap.material === null) return null
  const volume = g.bodies.reduce((a, b) => a + b.volume, 0)
  return volume * snap.material.density * 1000
}

/** The tree's warning for an item whose faces moved or vanished after a geometry change. */
export function targetWarning(item: ItemSnapshot): string | null {
  if (item.status === "lost") return "Lost its faces after the part changed. Edit to pick again."
  if (item.status === "needs-confirmation")
    return "Re-matched after the part changed. Check the faces."
  if (item.status !== null && item.faces.length === 0)
    return "Points at no faces. Edit to pick again."
  return null
}

/** A reaction row's name: the fixture's tree label ("Fixed-1"), else what the summary calls it. */
export const reactionName = (
  snap: { readonly items: readonly { readonly id: string; readonly label: string }[] },
  r: { readonly itemId: string; readonly name: string },
): string => snap.items.find((i) => i.id === r.itemId)?.label ?? r.name
