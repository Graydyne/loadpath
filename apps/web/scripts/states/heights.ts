// The heights the /states index starts each entry's frames at (src/gallery/heights.json), as the
// runner measured them: one per entry, the taller of its themes, so a row's frames line up and
// neither is cut off.

export type Heights = Readonly<Record<string, number>>

/**
 * `old` with this run's measurements in place of what it had for those entries. With `keep`, the
 * set of every entry in the gallery, entries no longer in it are dropped. Sorted by id, so the
 * file diffs cleanly.
 */
export function mergeHeights(
  old: Heights,
  measured: readonly { readonly id: string; readonly height: number }[],
  keep?: ReadonlySet<string>,
): Record<string, number> {
  const fresh = new Map<string, number>()
  for (const { id, height } of measured)
    fresh.set(id, Math.max(fresh.get(id) ?? 0, Math.ceil(height)))
  const all = { ...old, ...Object.fromEntries(fresh) }
  return Object.fromEntries(
    Object.entries(all)
      .filter(([id]) => keep === undefined || keep.has(id))
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}
