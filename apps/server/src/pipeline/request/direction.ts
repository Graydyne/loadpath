import type { Direction, LoadpathError } from "@loadpath/contracts"
import { type LoadedGeometry, type LoadItem, loadDirection } from "@loadpath/study"
import { Result } from "effect"

/**
 * Which way a load acts on this geometry: a direction taken from the part is worked out here
 * (refused when it gives none); null when the load has no direction now.
 */
export const directionOn = (
  item: LoadItem,
  geometry: LoadedGeometry,
): Result.Result<Direction | null, LoadpathError> => {
  const resolved = loadDirection(item, geometry)
  if (resolved === null) return Result.succeed(null)
  return Result.map(resolved, (r) => r.direction)
}
