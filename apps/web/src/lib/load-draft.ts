import type {
  AvailableLoadKind,
  CommandJson,
  DirectionSchema,
  FixedDirectionSchema,
  Vec3,
} from "@loadpath/contracts"
import type { TargetJson } from "./patch"
import type { SelectorJson } from "./selection"

/**
 * A direction as commands carry it: an axis label, a vector, or a reference to the part
 * ({"normal": …}, {"along": …}, with an optional "reverse").
 */
export type DirectionJson = typeof DirectionSchema.Encoded
/** Gravity's direction: an axis or a vector only. */
type FixedDirectionJson = typeof FixedDirectionSchema.Encoded

interface DraftBase {
  /** Parsed, normalised quantity text, e.g. "500 N" (pressure: negative pulls). */
  readonly value: string
  readonly name: string
}

/** Kinds that act along a direction on faces or a patch of one. */
type FaceForceKind = Exclude<AvailableLoadKind, "gravity" | "remote" | "pressure" | "temperature">

/**
 * What the load editor holds, one shape per kind, so a pressure can't carry a direction and a
 * remote load always has its point.
 */
export type LoadDraft =
  | (DraftBase & { readonly kind: "gravity"; readonly direction: FixedDirectionJson })
  | (DraftBase & { readonly kind: "pressure"; readonly target: TargetJson })
  /** The whole part at a temperature: no faces, no direction; stress-free at `reference`. */
  | (DraftBase & { readonly kind: "temperature"; readonly reference?: string })
  | {
      readonly [K in FaceForceKind]: DraftBase & {
        readonly kind: K
        readonly target: TargetJson
        readonly direction: DirectionJson
      }
    }[FaceForceKind]
  | (DraftBase & {
      readonly kind: "remote"
      readonly target: SelectorJson
      readonly direction: DirectionJson
      readonly point: Vec3
    })

export type LoadDraftOf<K extends AvailableLoadKind> = Extract<LoadDraft, { readonly kind: K }>

/** The load.add of one kind, as the app sends it. */
export type LoadAddJson<K extends AvailableLoadKind> = Extract<
  CommandJson,
  { readonly cmd: "load.add"; readonly kind: K }
>

/** What the load editor's fields hold, for a kind to make its draft from. */
export interface LoadFields {
  /** The value as parsed, without a sign. */
  readonly value: string
  /** Pull out instead of push in (a load normal to its faces), or a reversed reference. */
  readonly reversed: boolean
  /** The picked faces, or a patch of one when the kind takes patches; null until picked. */
  readonly target: TargetJson | null
  /** The picked faces, whole; null until picked. */
  readonly faces: SelectorJson | null
  readonly direction: DirectionJson
  readonly point: Vec3
  /** A temperature load's stress-free temperature, parsed; null for every other kind. */
  readonly reference: string | null
  readonly name: string
}
