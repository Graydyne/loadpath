import type { GeometrySnapshot } from "@loadpath/contracts"
import type { FeatureHandle } from "@loadpath/text"
import { placesOf } from "./features"

type Loaded = Pick<
  Extract<GeometrySnapshot, { status: "loaded" }>,
  "faces" | "features" | "bbox" | "sha256"
>

let last: { readonly sha: string; readonly handles: readonly FeatureHandle[] } | null = null

/**
 * Each hole, boss, hole pattern and pocket's handle with every way the place namer says it, for agent text
 * (`withHandles`): "the front hole in the base" → hole1. Kept while the same part is loaded.
 */
export const featureHandles = (g: Loaded): readonly FeatureHandle[] => {
  if (last?.sha === g.sha256) return last.handles
  const places = placesOf(g.faces, g.features, g.bbox)
  const handles = [
    ...[...places.features].map(([handle, w]) => ({
      handle,
      words: [...new Set([w.full, w.short])],
    })),
    ...places.groups.map((group) => ({ handle: group.handle, words: [group.words] })),
  ]
  last = { sha: g.sha256, handles }
  return handles
}
