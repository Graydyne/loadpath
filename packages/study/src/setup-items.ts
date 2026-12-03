import {
  type Author,
  type ItemSnapshot,
  type LoadKind,
  type SupportKind,
  isMaterialId,
  materialLibrary,
} from "@loadpath/contracts"

/*
 * How a study's setup reads in a report: each item's kind in SolidWorks Simulation's words, its
 * label and sentence. The server's exported report and the app's report page both build their
 * rows here, from the item snapshot both of them hold, so the two cannot disagree.
 */

/** Fixture types as SolidWorks Simulation titles them. */
export const SUPPORT_TITLE: { readonly [K in SupportKind]: string } = {
  fixed: "Fixed Geometry",
  sliding: "Roller/Slider",
  pinned: "Fixed Hinge",
}

/** External load types as SolidWorks Simulation titles them. */
export const LOAD_TITLE: { readonly [K in LoadKind]: string } = {
  force: "Force",
  pressure: "Pressure",
  gravity: "Gravity",
  bearing: "Bearing Load",
  remote: "Remote Load",
}

export const REFINE_TITLE = "Mesh Control"

/** One fixture, load or mesh control as a report row. */
export interface SetupItem {
  readonly id: string
  /** The tree's label: the author's name for it, else "Fixed-1", "Force-2". */
  readonly name: string
  /** The kind's title: "Fixed Geometry", "Force", "Mesh Control". */
  readonly type: string
  /** One sentence: "Force 500 N on face.top, −Z." */
  readonly description: string
  readonly createdBy: Author
  readonly suppressed: boolean
}

const titleOf = (item: ItemSnapshot): string => {
  const c = item.command
  switch (c.cmd) {
    case "support.add":
      return SUPPORT_TITLE[c.kind]
    case "load.add":
      return LOAD_TITLE[c.kind]
    default:
      return REFINE_TITLE
  }
}

export const setupItem = (item: ItemSnapshot): SetupItem => ({
  id: item.id,
  name: item.label,
  type: titleOf(item),
  description: `${item.sentence}.`,
  createdBy: item.createdBy,
  suppressed: item.suppressed,
})

/** Where a material's values come from, for the report's material row. */
export const materialSource = (id: string | null): string =>
  id !== null && isMaterialId(id)
    ? materialLibrary[id].source
    : "Custom values entered in the study."

/** The global mesh setting in words: "auto" → "Automatic", "fine" → "Fine", "2 mm" → "2 mm elements". */
export const meshDescription = (size: string): string =>
  size === "auto"
    ? "Automatic"
    : /^\d/.test(size)
      ? `${size} elements`
      : `${size.charAt(0).toUpperCase()}${size.slice(1)}`
