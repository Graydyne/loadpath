import { useId, useState } from "react"
import { type FaceId, type LoadKind, plural } from "@loadpath/contracts"
import { facesPlace } from "@loadpath/study"
import { LOAD_UI, SUPPORT_KIND_UI } from "../../lib/item-kinds"
import { parseField, type QuantityKind } from "../../lib/quantity"
import {
  bulkEdit,
  draftOf,
  sharedFields,
  type Shared,
  type SharedFields,
} from "../../lib/shared-fields"
import { itemView, partPlaces } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { FieldRow } from "@/components/common/FieldRow"
import { UnitInput } from "@/components/common/UnitInput"
import { Checkbox } from "@/components/ui/checkbox"
import type { IconName } from "../icon"
import { KindList, PropertiesPanel } from "./PropertiesPanel"

const LENGTH: QuantityKind = { dimension: "length", sign: "positive" }

type Noun = { readonly one: string; readonly other: string }

const LOADS: { readonly [K in LoadKind]: Noun } = {
  force: { one: "force", other: "forces" },
  pressure: { one: "pressure", other: "pressures" },
  gravity: { one: "gravity load", other: "gravity loads" },
  bearing: { one: "bearing load", other: "bearing loads" },
  remote: { one: "remote force", other: "remote forces" },
}

/** What the items are called: fixtures, forces, mesh controls. */
function nounOf(fields: SharedFields): Noun {
  switch (fields.kind) {
    case "support":
      return { one: "fixture", other: "fixtures" }
    case "load":
      return LOADS[fields.load]
    case "refine":
      return { one: "mesh control", other: "mesh controls" }
    case "different":
      return { one: "item", other: "items" }
  }
}

const iconOf = (fields: SharedFields): IconName =>
  fields.kind === "support"
    ? "fixed"
    : fields.kind === "load"
      ? LOAD_UI[fields.load].icon
      : fields.kind === "refine"
        ? "mesh-control"
        : "square-dashed-mouse-pointer"

/**
 * A quantity several items share, or "Mixed": the field is empty with Mixed as its placeholder,
 * and typing sets every item (Penpot). Scrubbing needs a value to move, so a Mixed field has none.
 */
function SharedQuantity({
  label,
  kind,
  help,
  opened,
  onChange,
}: {
  label: string
  kind: QuantityKind
  help: string
  opened: Shared<string>
  /** The field as edited: Mixed while empty and Mixed at open, else its value; null if invalid. */
  onChange: (field: Shared<string> | null) => void
}) {
  const [text, setText] = useState(opened.kind === "same" ? opened.value : "")
  return (
    <UnitInput
      label={label}
      kind={kind}
      value={text}
      {...(opened.kind === "mixed" ? { placeholder: "Mixed" } : {})}
      help={help}
      onChange={(next) => {
        setText(next)
        if (next.trim() === "" && opened.kind === "mixed") return onChange(opened)
        const parsed = parseField(next, kind)
        onChange(parsed.ok ? { kind: "same", value: parsed.text } : null)
      }}
    />
  )
}

/**
 * The Properties panel for several items at once: the fields they share, "Mixed" where they
 * differ, and OK sends only what was set, to every item, as one change (one undo step).
 */
export function ItemsPanel({ snap, ids }: { snap: StudySnapshot; ids: readonly string[] }) {
  const close = useUi((s) => s.closeEditor)
  // The items as the panel opened: OK compares with these, so a field left alone keeps whatever
  // an agent set meanwhile (plans/007).
  const [opened] = useState(() =>
    snap.items.flatMap((i) => (ids.includes(i.id) ? (itemView(i) ?? []) : [])),
  )
  const [fields] = useState(() => sharedFields(opened))
  const [draft, setDraft] = useState(() => draftOf(fields))
  const [invalid, setInvalid] = useState(false)
  const suppressId = useId()
  const counted = plural(fields.ids.length, nounOf(fields))
  const places = partPlaces(snap)
  const facesLine =
    fields.faces.kind === "mixed"
      ? `Each keeps its own faces.`
      : places === null || fields.faces.value.length === 0
        ? null
        : // The snapshot types face ids as plain strings; they are the part's face ids.
          `All on ${facesPlace(places, fields.faces.value as readonly FaceId[])}.`

  const setQuantity = (field: Shared<string> | null) => {
    setInvalid(field === null)
    if (field === null) return
    setDraft((d) =>
      d.kind === "load" ? { ...d, value: field } : d.kind === "refine" ? { ...d, size: field } : d,
    )
  }

  const ok = async () => {
    const command = bulkEdit(opened, draft)
    if (command === null) {
      close()
      return null
    }
    return exec(command, { quiet: true })
  }

  return (
    <PropertiesPanel
      icon={iconOf(fields)}
      tone={fields.kind === "support" ? "fixture" : fields.kind === "load" ? "load" : "default"}
      title={`Edit ${counted}`}
      about={`Changes all ${counted}. A field marked Mixed stays as each one has it until you set it.`}
      okDisabled={invalid}
      okReason={invalid ? "Fix the value." : null}
      onOk={ok}
      onCancel={close}
    >
      {facesLine === null ? null : <p className="text-xs text-pretty">{facesLine}</p>}
      {draft.kind === "support" ? (
        <KindList
          label="Fixture type"
          tone="fixture"
          kinds={SUPPORT_KIND_UI}
          value={draft.type.kind === "same" ? draft.type.value : null}
          onChange={(kind) => setDraft({ ...draft, type: { kind: "same", value: kind } })}
        />
      ) : null}
      {fields.kind === "load" ? (
        <SharedQuantity
          label={LOAD_UI[fields.load].valueLabel}
          kind={LOAD_UI[fields.load].quantity}
          help={LOAD_UI[fields.load].help}
          opened={fields.value}
          onChange={setQuantity}
        />
      ) : null}
      {fields.kind === "refine" ? (
        <SharedQuantity
          label="Element size"
          kind={LENGTH}
          help="Element size on each item's faces."
          opened={fields.size}
          onChange={setQuantity}
        />
      ) : null}
      <FieldRow label="Suppressed" htmlFor={suppressId}>
        <Checkbox
          id={suppressId}
          // Mixed reads as a dash; its first click suppresses them all (Penpot).
          checked={draft.suppressed.kind === "same" && draft.suppressed.value}
          indeterminate={draft.suppressed.kind === "mixed"}
          onCheckedChange={(on) =>
            setDraft({
              ...draft,
              suppressed: { kind: "same", value: draft.suppressed.kind === "mixed" ? true : on },
            })
          }
        />
      </FieldRow>
    </PropertiesPanel>
  )
}
