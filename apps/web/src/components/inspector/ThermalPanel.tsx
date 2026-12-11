import { useId, useState } from "react"
import type { ThermalKind } from "@loadpath/contracts"
import { THERMAL_KIND_UI, THERMAL_UI } from "../../lib/item-kinds"
import {
  type ThermalField,
  fieldValue,
  thermalCommand,
  thermalFieldValues,
} from "../../lib/kinds/thermals"
import { tokenFaces, tokensToSelector } from "../../lib/selection"
import { thermalsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import type { Target } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { useDraft } from "../../state/use-draft"
import { changedOnly } from "../../lib/edit-command"
import { SelectionBox } from "@/components/common/SelectionBox"
import { UnitInput } from "@/components/common/UnitInput"
import { FieldRow } from "@/components/common/FieldRow"
import { Input } from "@/components/ui/input"
import { KindList, PropertiesPanel, TextField } from "./PropertiesPanel"

type Values = Record<ThermalField["key"], string>

/** "Use 0 to 1": what a number field takes, said when it is refused. */
const numberError = (f: ThermalField, text: string): string | null =>
  f.accepts.kind === "number" && fieldValue(f, text) === null
    ? `Use ${f.accepts.min} to ${f.accepts.max}.`
    : null

/**
 * A heat boundary's panel (docs/specs/study-types/04 §8): its type, the faces it acts on and its
 * values in the person's units. OK sends exactly one thermal.add (or item.update of the item).
 */
export function ThermalPanel({
  snap,
  target: opened,
}: {
  snap: StudySnapshot
  target: Target<ThermalKind>
}) {
  const item = thermalsOf(snap).find((t) => t.id === opened.edit)
  const [kind, setKind] = useState<ThermalKind>(item?.command.kind ?? opened.new ?? "convection")
  const [values, setValues] = useState<Values>(() =>
    thermalFieldValues(kind, item?.command ?? null),
  )
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setPick = useUi((s) => s.setPick)
  const close = useUi((s) => s.closeEditor)
  const ui = THERMAL_UI[kind]
  const { command, reason } = thermalCommand({
    kind,
    values,
    target: tokensToSelector(pick),
    name,
    editing: item?.id ?? null,
  })
  useDraft(command, tokenFaces(pick))
  // The command as the editor opened; OK sends only what differs from it (changedOnly).
  const sentAtOpen = useState(command)[0]
  const ok = async () => {
    if (command === null) return null
    const send = changedOnly(command, sentAtOpen)
    if (send === null) {
      close()
      return null
    }
    return exec(send, { quiet: true })
  }

  return (
    <PropertiesPanel
      icon={ui.icon}
      tone="thermal"
      title={item ? `Edit ${item.label}` : ui.title}
      about={ui.tooltip}
      okDisabled={reason !== null}
      okReason={reason}
      onOk={ok}
      onCancel={close}
    >
      {!item ? (
        <KindList
          label="Thermal load type"
          kinds={THERMAL_KIND_UI}
          value={kind}
          onChange={(k) => {
            setKind(k)
            setValues(thermalFieldValues(k, null))
          }}
          tone="thermal"
        />
      ) : null}
      <SelectionBox
        label="Faces"
        tone="thermal"
        tokens={pick}
        onChange={setPick}
        snapshot={snap}
        placeholder={
          ui.faces === "optional" ? "None: the whole part" : "Click faces, or type face.top…"
        }
      />
      {ui.fields.map((f) =>
        f.accepts.kind === "quantity" ? (
          <UnitInput
            key={f.key}
            label={f.label}
            help={f.help}
            kind={f.accepts.quantity}
            value={values[f.key]}
            onChange={(v) => setValues((was) => ({ ...was, [f.key]: v }))}
          />
        ) : (
          <NumberField
            key={f.key}
            field={f}
            value={values[f.key]}
            onChange={(v) => setValues((was) => ({ ...was, [f.key]: v }))}
          />
        ),
      )}
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        placeholder={item?.label ?? ui.title}
      />
    </PropertiesPanel>
  )
}

/** A plain number with its range (emissivity), its meaning on the label's hover. */
function NumberField({
  field,
  value,
  onChange,
}: {
  field: ThermalField
  value: string
  onChange: (v: string) => void
}) {
  const id = useId()
  const error = numberError(field, value)
  return (
    <FieldRow
      label={field.label}
      htmlFor={id}
      help={field.help}
      invalid={error !== null}
      error={error}
    >
      <Input
        id={id}
        value={value}
        inputMode="decimal"
        spellCheck={false}
        aria-invalid={error !== null}
        onChange={(e) => onChange(e.target.value)}
        className="num h-7"
      />
    </FieldRow>
  )
}
