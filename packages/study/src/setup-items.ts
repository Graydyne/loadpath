import {
  type Author,
  type ItemSnapshot,
  LOAD_KINDS,
  type LoadKind,
  SUPPORT_KINDS,
  type SupportKind,
  isMaterialId,
  materialLibrary,
} from "@loadpath/contracts"
import { byKind } from "./by-kind"
import type { Material } from "./model"
import { CONNECTOR_STUDY } from "./kinds/connectors"
import { ITEM_STUDY } from "./kinds/items"
import { LOAD_STUDY } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"

/*
 * How a study's setup reads in a report: each item's kind in SolidWorks Simulation's words, its
 * label and sentence. The server's exported report and the app's report page both build their
 * rows here, from the item snapshot both of them hold, so the two cannot disagree.
 */

/** Each fixture kind's report title (kinds/supports/<kind>.ts). */
export const SUPPORT_TITLE: { readonly [K in SupportKind]: string } = byKind(
  SUPPORT_KINDS,
  (k) => SUPPORT_STUDY[k].title,
)

/** Each load kind's report title (kinds/loads/<kind>.ts). */
export const LOAD_TITLE: { readonly [K in LoadKind]: string } = byKind(
  LOAD_KINDS,
  (k) => LOAD_STUDY[k].title,
)

export const REFINE_TITLE = "Mesh Control"

/** One fixture, load or mesh control as a report row. */
export interface SetupItem {
  readonly id: string
  /** The tree's label: the author's name for it, else "Fixed-1", "Force-2". */
  readonly name: string
  /** The kind's title: "Fixed Geometry", "Force", "Mesh Control". */
  readonly type: string
  /** One sentence in place words: "Force 500 N on the top of the base, −Z." */
  readonly description: string
  readonly createdBy: Author
  readonly suppressed: boolean
}

const titleOf = (item: ItemSnapshot): string => {
  const c = item.command
  if (c.cmd === "support.add") return SUPPORT_TITLE[c.kind]
  if (c.cmd === "load.add") return LOAD_TITLE[c.kind]
  if (c.cmd === "mesh.refine") return REFINE_TITLE
  if (c.cmd === "connector.add") return CONNECTOR_STUDY[c.kind].label
  // Every other item kind is titled by its own entry in the item table.
  return ITEM_STUDY[item.kind].label
}

export const setupItem = (item: ItemSnapshot): SetupItem => ({
  id: item.id,
  name: item.label,
  type: titleOf(item),
  description: `${item.plain}.`,
  createdBy: item.createdBy,
  suppressed: item.suppressed,
})

/** Where a material's values come from, for the report's material row. */
export const materialSource = (id: string | null): string =>
  id !== null && isMaterialId(id)
    ? materialLibrary[id].source
    : "Custom values entered in the study."

/** Where a study's material comes from: the library's sources, or a custom material's own note. */
export const sourceOfMaterial = (material: Material): string =>
  ("custom" in material.command ? material.command.custom.source : undefined) ??
  materialSource(material.id)

/** The global mesh setting in words: "auto" → "Automatic", "fine" → "Fine", "2 mm" → "2 mm elements". */
export const meshDescription = (size: string): string =>
  size === "auto"
    ? "Automatic"
    : /^\d/.test(size)
      ? `${size} elements`
      : `${size.charAt(0).toUpperCase()}${size.slice(1)}`
