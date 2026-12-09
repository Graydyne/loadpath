import { ANALYSIS_KIND } from "./analysis-kinds"
import { LOAD_STUDY } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"
import type { Item, Study } from "./model"

/*
 * When one study's results are another's times a number. In a linear static study every
 * response (displacements, strains, stresses, reactions) is linear in the loads, so with a single
 * load, changing only its magnitude by k multiplies them all by k; the mesh, the hot spots (picked
 * by stress relative to the peak and the median) and each spot's growth on the refined mesh are
 * unchanged, so the singularity and convergence checks come out the same. Anything else (a second
 * load, an enforced displacement, contact, a load not linear in its value, any other change)
 * gives null: solve it.
 */

const magnitudeOf = (item: Item): number | null => {
  const value: unknown = "value" in item.command ? item.command.value : undefined
  if (typeof value !== "object" || value === null || !("value" in value)) return null
  return typeof value.value === "number" ? value.value : null
}

/** The item as a whole, its magnitude left out. */
const withoutMagnitude = (item: Item): string =>
  JSON.stringify({
    ...item,
    command: Object.fromEntries(Object.entries(item.command).filter(([k]) => k !== "value")),
  })

/** Everything about a study but its part, its items and its history. */
const setting = (study: Study): string =>
  JSON.stringify([study.selections, study.materials, study.mesh, study.analysis])

const active = (s: Study): readonly Item[] => s.items.filter((i) => !i.suppressed)

/**
 * k when `variant`'s response is exactly `reference`'s times k: both linear static studies of the
 * same part with one load between them, which differs only in its magnitude. Null otherwise.
 */
export const loadScale = (reference: Study, variant: Study): number | null => {
  if (!ANALYSIS_KIND[reference.analysis.type].linearInLoads) return null
  if (variant.geometry !== reference.geometry) return null
  if (setting(reference) !== setting(variant)) return null
  const items = active(reference)
  const others = active(variant)
  if (items.length !== others.length) return null
  let k: number | null = null
  for (const [i, item] of items.entries()) {
    const other = others[i]
    if (other === undefined || other.id !== item.id) return null
    if (item.kind === "support") {
      if (!SUPPORT_STUDY[item.command.kind].setsNothing) return null
      if (JSON.stringify(item) !== JSON.stringify(other)) return null
    } else if (item.kind === "load") {
      // A second load would stay as it is while the first changes: not a scaling.
      if (k !== null || !LOAD_STUDY[item.command.kind].scales) return null
      if (withoutMagnitude(item) !== withoutMagnitude(other)) return null
      const from = magnitudeOf(item)
      const to = magnitudeOf(other)
      if (from === null || to === null || !(from > 0) || !(to > 0)) return null
      k = to / from
    } else if (item.kind === "refine") {
      if (JSON.stringify(item) !== JSON.stringify(other)) return null
    } else return null
  }
  return k !== null && Number.isFinite(k) ? k : null
}
