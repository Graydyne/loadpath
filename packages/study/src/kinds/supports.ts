import type { FaceInfo, SupportKind } from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadedGeometry } from "../features"
import type { HeldFace } from "../kinematics"
import type { Target } from "../model"
import { type ShapeError, asCylinder } from "../support-geometry"
import { COMPONENTS_STUDY } from "./supports/components"
import { ELASTIC_STUDY } from "./supports/elastic"
import { FIXED_STUDY } from "./supports/fixed"
import { PINNED_STUDY } from "./supports/pinned"
import { REMOTE_SUPPORT_STUDY } from "./supports/remote"
import { SLIDING_STUDY } from "./supports/sliding"
import { SYMMETRY_STUDY } from "./supports/symmetry"
import type { SupportStudy } from "./types"

/** What each fixture kind means to the study, keyed by the contract's SUPPORT_KINDS. */
export const SUPPORT_STUDY: { readonly [K in SupportKind]: SupportStudy } = {
  fixed: FIXED_STUDY,
  sliding: SLIDING_STUDY,
  pinned: PINNED_STUDY,
  components: COMPONENTS_STUDY,
  symmetry: SYMMETRY_STUDY,
  elastic: ELASTIC_STUDY,
  remote: REMOTE_SUPPORT_STUDY,
}

/** The fit rule for one face, for a UI that checks a pick before it becomes a target. */
export const faceFits = (kind: SupportKind | "bearing", face: FaceInfo): boolean =>
  kind === "bearing" ? asCylinder(face) !== null : SUPPORT_STUDY[kind].fits(face)

/**
 * Whether a support's faces fit its kind. A kind this build cannot apply holds nothing yet; its
 * refusal is its own problem (checks.ts), so it is not a misfit here.
 */
export const supportFits = (
  kind: SupportKind,
  target: Target,
  geometry: LoadedGeometry,
): Result.Result<readonly HeldFace[], ShapeError> => {
  const holds = SUPPORT_STUDY[kind].holds
  return holds === null ? Result.succeed([]) : holds(target, geometry)
}
