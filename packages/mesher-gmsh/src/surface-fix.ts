import { formatNumber } from "@loadpath/contracts"
import type { SurfaceFix } from "./types.ts"

/** "f252 did not mesh (…); Loadpath re-meshed that face alone with …": one sentence per face. */
export const surfaceFixSentence = (fix: SurfaceFix): string =>
  `${fix.face} did not mesh (${fix.error}); Loadpath re-meshed that face alone with ${fix.algorithm}${
    fix.curvatureFloor < 1
      ? `, curvature sizing held to ${formatNumber(fix.curvatureFloor)} of the element size`
      : " and no curvature sizing"
  }.`
