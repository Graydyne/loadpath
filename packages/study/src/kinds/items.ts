import type { ItemKind, MutatingCommandName } from "@loadpath/contracts"

/** What each kind of study item is called, and the command that adds one. */
export interface ItemKindStudy {
  /** How a sentence names every item of the kind: "fixtures", "loads". */
  readonly words: string
  /** The command that adds one. */
  readonly addedBy: MutatingCommandName
  /** The tree's default label stem for kinds without sub-kinds: "Mesh Control" gives "Mesh Control-3". */
  readonly label: string
}

export const ITEM_STUDY: { readonly [K in ItemKind]: ItemKindStudy } = {
  support: { words: "fixtures", addedBy: "support.add", label: "Fixture" },
  load: { words: "loads", addedBy: "load.add", label: "Load" },
  thermal: { words: "heat boundaries", addedBy: "thermal.add", label: "Heat Boundary" },
  contact: { words: "connections", addedBy: "contact.set", label: "Connection" },
  connector: { words: "connectors", addedBy: "connector.add", label: "Connector" },
  refine: { words: "mesh controls", addedBy: "mesh.refine", label: "Mesh Control" },
  shell: { words: "shell thicknesses", addedBy: "shell.set", label: "Shell" },
  beam: { words: "beam sections", addedBy: "beam.set", label: "Beam" },
}
