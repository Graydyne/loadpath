import type {
  DirectionSpec,
  Direction,
  ExpectedLoadKind,
  FaceInfo,
  LoadKind,
  LoadOf,
  Vec3,
} from "@loadpath/contracts"
import type { Result } from "effect"
import type { LoadedGeometry } from "../features"
import type { HeldFace } from "../kinematics"
import type { Target } from "../model"
import type { ShapeError } from "../support-geometry"

/*
 * What each load and fixture kind means to the study, one file per kind (kinds/loads/<kind>.ts,
 * kinds/supports/<kind>.ts): its titles, its sentences, the shape its faces must have and how it
 * holds the part. Code elsewhere asks these tables, never `kind === "…"`
 * (test/no-kind-switch.test.ts), so a kind is added by adding its file.
 */

/** The words a load sentence is made of, worked out by the caller for its own context. */
export interface LoadWords {
  /** Where it acts: the target in words, or "the whole part". */
  readonly at: string
  /** Which way it acts on the part now ("along −Z (down)"); "" when it has no direction. */
  readonly way: string
  /** A direction as written: "−Z", "normal to the top of the base". */
  readonly direction: (d: DirectionSpec) => string
  /** A unit vector in words: "−Z (down)". */
  readonly vector: (v: Vec3) => string
  /** A quantity as typed, in Loadpath's number style: "1,000 N". */
  readonly quantity: (q: { readonly text: string }) => string
  /** A force as typed; a mass also says its weight: "5 kg (49.03 N)". */
  readonly force: (q: {
    readonly text: string
    readonly value: number
    readonly mass: number | null
  }) => string
}

/** ", on the top" after a direction with a comma in it, " on the top" otherwise. */
export const onAt = (w: LoadWords): string => (w.way.includes(",") ? `, on ${w.at}` : ` on ${w.at}`)

export interface LoadStudy<K extends LoadKind> {
  /** The report's title for the kind: "Force", "Bearing Load". */
  readonly title: string
  /** The tree's default label stem: "Force" gives "Force-2". */
  readonly label: string
  /** What a sentence calls one, lowercase: "force", "bearing load". */
  readonly noun: string
  /** The tree's short sentence: "Force 500 N on the top of the base, −Z". */
  readonly short: (c: LoadOf<K>, w: LoadWords) => string
  /** The setup restated: "Loaded by a 500 N force along −Z (down) on the top of the base." */
  readonly sentence: (c: LoadOf<K>, w: LoadWords) => string
  /** A command alone, for history from files written before sentences: "Added force 500 N on hole2". */
  readonly added: (c: LoadOf<K>, w: LoadWords) => string
  /** Its value as a request would say it. */
  readonly valueWords: (c: LoadOf<K>, w: LoadWords) => string
  /** Which of a request's loads it counts as (study.check expect); null: none yet. */
  readonly family: ExpectedLoadKind | null
  /** What its value is checked against for a unit slip; null: no such check. */
  readonly magnitude: "acceleration" | "pressure" | "force" | null
  /** True when it acts on its faces, so on a held face it goes straight into the support. */
  readonly onFaces: boolean
  /**
   * True when the force it applies is proportional to its value (a force, a pressure; not a
   * spin, whose force goes with its square, or a temperature): in a linear study with it alone,
   * doubling the value doubles every response.
   */
  readonly scales: boolean
  /**
   * Where it acts, as an editor asks for it and a picture draws it: on its faces; on the whole
   * part (no faces to pick, drawn once at the part's centre); or from a point off the part,
   * carried to its faces (drawn at the point).
   */
  readonly acts: "faces" | "body" | "point"
  /**
   * Which way it pushes: along its direction; normal to each face (into the part, out of it for
   * a negative value); or no single way to draw (a moment, a spin, a temperature).
   */
  readonly way: "direction" | "normal" | "none"
  /**
   * The shape its faces must have for its direction (a bearing's holes), if any, and the
   * direction it acts along on them (a bearing's, turned square to its holes).
   */
  readonly shape?: (
    target: Target,
    direction: Direction,
    geometry: LoadedGeometry,
  ) => Result.Result<LoadFit, ShapeError>
}

/** The direction a load acts along on its faces, and how far that turned the given one (rad). */
export interface LoadFit {
  readonly direction: Direction
  readonly turned: number
}

export interface SupportStudy {
  /** The report's title for the kind: "Fixed Geometry". */
  readonly title: string
  /** The tree's default label stem: "Fixed" gives "Fixed-1". */
  readonly label: string
  /** What a sentence calls one, lowercase: "fixed support", "symmetry plane". */
  readonly noun: string
  /** The tree's short sentence: "Fixed support on the 2 bolt holes". */
  readonly short: (at: string) => string
  /** The setup restated: "Held fixed at the 2 bolt holes." */
  readonly sentence: (at: string) => string
  /** The fit rule for one face, for a UI that checks a pick before it becomes a target. */
  readonly fits: (face: FaceInfo) => boolean
  /**
   * The faces it holds, each with the motions it stops, or why the target's faces do not fit
   * it. Null for a kind this build cannot apply yet.
   */
  readonly holds:
    | ((target: Target, geometry: LoadedGeometry) => Result.Result<readonly HeldFace[], ShapeError>)
    | null
  /** True when a load on its faces goes straight into it (it holds them in every direction a load pushes). */
  readonly takesLoad: boolean
  /** True when it stops a flat face moving along itself, so a load down a plate's edge goes into it. */
  readonly holdsAlongFace: boolean
  /**
   * True when it holds its faces still or on springs and sets no displacement of its own, so
   * the response scales with the loads alone.
   */
  readonly setsNothing: boolean
  /** True when one a request does not name is only a warning (it often models symmetry or contact). */
  readonly extraIsWarning: boolean
}
