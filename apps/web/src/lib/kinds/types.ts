import type { AvailableLoadKind } from "@loadpath/contracts"
import type { IconName } from "../../components/icon"
import type { LoadAddJson, LoadDraftOf, LoadFields } from "../load-draft"
import type { QuantityKind } from "../quantity"

/*
 * How a fixture or load kind looks and starts in the UI, one file per kind
 * (kinds/supports/<kind>.ts, kinds/loads/<kind>.ts). Only kinds this build applies have one: the
 * tables in item-kinds.tsx are keyed by contracts' AvailableSupportKind and AvailableLoadKind, so
 * a lane that flips a kind to available must add its file here before the web compiles. The
 * panels ask these entries (and study's LOAD_STUDY for where a load acts), never the kind.
 */

export interface SupportUi {
  /** "Fixed Geometry", as the report and the tree name the kind. */
  readonly title: string
  readonly icon: IconName
  /** One sentence on what the fixture does, for the command bar and the panel. */
  readonly tooltip: string
}

/** The fixture panel's fields for a kind this build applies. */
export interface SupportEditor extends SupportUi {
  /** Part of a flat face (a patch) can be held, not only whole faces. */
  readonly patch: boolean
  /** What its faces must be, said when a pick fails its fit rule (study faceFits); null: any face fits. */
  readonly misfit: string | null
}

export interface LoadUi extends SupportUi {
  /** What a new load of this kind starts at. */
  readonly defaultValue: string
  /** What its value field accepts: the same rules as load.add. */
  readonly quantity: QuantityKind
  /** The value field's label and its help text. */
  readonly valueLabel: string
  readonly help: string
  /** What several of them are called in the bulk editor: "3 forces". */
  readonly noun: { readonly one: string; readonly other: string }
}

/** The load panel's fields for a kind this build applies, and the command they make. */
export interface LoadEditor<K extends AvailableLoadKind> extends LoadUi {
  /** The faces box: what it is called and what it suggests (unused by a load on the whole part). */
  readonly faces: { readonly label: string; readonly placeholder: string }
  /** Part of a flat face (a patch) can be loaded, not only whole faces. */
  readonly patch: boolean
  /** Its default is a physical constant (standard gravity), so the value field offers it back. */
  readonly resets: boolean
  /**
   * A second temperature the kind is measured from (a temperature load's stress-free
   * temperature): its row's label, its meaning on hover and where it starts. Absent for others.
   */
  readonly reference?: { readonly label: string; readonly help: string; readonly start: string }
  /** The panel's fields as this kind's draft; null until they say enough. */
  readonly draft: (fields: LoadFields) => LoadDraftOf<K> | null
  /** The load.add a draft makes (without its name). */
  readonly command: (draft: LoadDraftOf<K>) => LoadAddJson<K>
}

/** The faces box of a load on faces. */
export const FACES_BOX = { label: "Faces", placeholder: "Click faces, or type face.top…" }

export const FORCE_QUANTITY: QuantityKind = { dimension: "force-or-mass", sign: "positive" }
