import type { GalleryArea, GalleryEntry } from "./types"

export const AREAS: readonly GalleryArea[] = [
  "verdict-run",
  "viewport-legend",
  "tree-inspector",
  "report",
  "chrome",
  "lobby",
  "activity",
  "rules",
]

// Each area agent owns apps/web/src/gallery/areas/<area>.ts(x) and exports `entries`. A missing
// file is an empty area, so the gallery works before every area exists.
const modules = import.meta.glob<{ entries?: readonly GalleryEntry[] }>("./areas/*.{ts,tsx}", {
  eager: true,
})

export const ENTRIES: readonly GalleryEntry[] = Object.values(modules).flatMap(
  (m) => m.entries ?? [],
)

/** Entries matching `?area=` and `?id=` (both optional). */
export function selectEntries(area: string | null, id: string | null): GalleryEntry[] {
  return ENTRIES.filter((e) => (area === null || e.area === area) && (id === null || e.id === id))
}
