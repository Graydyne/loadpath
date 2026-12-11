import {
  convert,
  BOLT_GRADES,
  BOLT_SIZES,
  type BoltGrade,
  type BoltSize,
  type ConnectorAddSchema,
  type FaceInfo,
  type FaceId,
  formatNumber,
  parseQuantity,
  proofLoad,
  proofLoadWords,
  sizesForHole,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { ItemSnapshot, StudySnapshot } from "../../protocol/snapshot"

/*
 * Typed views over the snapshot's connector items (assemblies specs 07 and 08) for the tree, the
 * Connector panel and the viewport: the creating command narrowed to connector.add, the faces it
 * holds, and a bolt's edit as the item.update an agent would send.
 */

export type ConnectorAddJson = typeof ConnectorAddSchema.Encoded

export type ConnectorView = ItemSnapshot & {
  readonly kind: "connector"
  readonly command: ConnectorAddJson
}

const connectorView = (item: ItemSnapshot): ConnectorView | null =>
  item.kind === "connector" && item.command.cmd === "connector.add"
    ? { ...item, kind: "connector", command: item.command as ConnectorAddJson }
    : null

export const connectorsOf = (snap: Pick<StudySnapshot, "items">): ConnectorView[] =>
  snap.items.flatMap((i) => connectorView(i) ?? [])

export const findConnector = (
  snap: Pick<StudySnapshot, "items">,
  id: string,
): ConnectorView | null => {
  const item = snap.items.find((i) => i.id === id)
  return item === undefined ? null : connectorView(item)
}

/** The faces a connector holds or passes through, for the viewport to tint. */
export const connectorFaces = (v: ConnectorView): readonly FaceId[] => v.faces as readonly FaceId[]

/** The smallest hole a bolt passes through, mm; null when its faces are not known. */
export const boltHole = (v: ConnectorView, faces: readonly FaceInfo[]): number | null => {
  const ids = new Set(v.faces)
  const radii = faces.flatMap((f) =>
    ids.has(f.id) && f.kind === "cylinder" && f.concave ? [f.radius] : [],
  )
  return radii.length === 0 ? null : 2 * Math.min(...radii)
}

/** The sizes a bolt can take: those its hole clears (and its own), else every size. */
export const boltSizes = (hole: number | null, current: BoltSize | null): readonly BoltSize[] => {
  const fits = hole === null ? [] : sizesForHole(hole)
  if (fits.length === 0) return BOLT_SIZES
  return BOLT_SIZES.filter((s) => fits.includes(s) || s === current)
}

export interface BoltEdit {
  readonly size: BoltSize
  readonly grade: BoltGrade
  /** As typed; empty for none. */
  readonly preload: string
}

export const boltEditOf = (c: ConnectorAddJson): BoltEdit | null =>
  c.kind === "bolt" ? { size: c.size, grade: c.grade ?? "8.8", preload: c.preload ?? "" } : null

export const isBoltGrade = (g: string): g is BoltGrade =>
  (BOLT_GRADES as readonly string[]).includes(g)
export const isBoltSize = (s: string): s is BoltSize =>
  (BOLT_SIZES as readonly string[]).includes(s)

/** 75% of the bolt's proof load as an explicit force, kN to 3 digits (Shigley's reusable joint). */
export const presetPreload = (e: BoltEdit): string =>
  `${formatNumber(convert("force", 0.75 * proofLoad(e.size, e.grade), "N", "kN"), 3)} kN`

/** A preload that parses but is above the proof load: the command would refuse it. */
export const preloadOver = (
  e: BoltEdit,
): { readonly say: string; readonly suggestion: string | null } | null => {
  const parsed = parseQuantity(e.preload.trim(), "force")
  if (e.preload.trim() === "" || Result.isFailure(parsed)) return null
  return parsed.success.value <= proofLoad(e.size, e.grade)
    ? null
    : {
        say: `Above ${proofLoadWords(e.size, e.grade)}.`,
        suggestion: `${formatNumber(convert("force", proofLoad(e.size, e.grade), "N", "kN"), 3)} kN`,
      }
}

/**
 * A bolt edit as an item.update's patch: every field the panel shows, a cleared preload as null
 * (which takes it out). The panel sends it through changedOnly, so only what changed goes.
 */
export const boltFields = (e: BoltEdit): Readonly<Record<string, string | null>> => {
  const preload = e.preload.trim()
  return { size: e.size, grade: e.grade, preload: preload === "" ? null : preload }
}
