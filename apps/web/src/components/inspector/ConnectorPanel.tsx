import {
  type CommandJson,
  BOLT_GRADE,
  BOLT_GRADES,
  BOLT_SIZE,
  CONNECTOR_KIND,
  FaceIdSchema,
  formatNumber,
  proofLoad,
  proofLoadWords,
} from "@loadpath/contracts"
import { useEffect, useMemo, useState } from "react"
import { FieldRow } from "@/components/common/FieldRow"
import { UnitInput } from "@/components/common/UnitInput"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  type BoltEdit,
  boltEditOf,
  boltHole,
  boltFields,
  boltSizes,
  findConnector,
  isBoltGrade,
  isBoltSize,
  preloadOver,
  presetPreload,
} from "../../lib/kinds/connectors"
import { changedOnly } from "../../lib/edit-command"
import { FORCE_QUANTITY } from "../../lib/kinds/types"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { PropertiesPanel } from "./PropertiesPanel"

/**
 * A spring, rigid link or bolt (assemblies specs 07, 08 and 09). A bolt's size, grade and preload
 * are edited here and sent as the item.update an agent would send; its holes show on the part
 * while the panel is open. A spring's or rigid link's setup is said in its sentence. The preload
 * is a force; the 75% preset only fills the field with that force, which OK then confirms.
 */
export function ConnectorPanel({ snap, id }: { snap: StudySnapshot; id: string }) {
  const close = useUi((s) => s.closeEditor)
  const setPreview = useUi((s) => s.setPreview)
  const v = findConnector(snap, id)
  const was = v === null ? null : boltEditOf(v.command)
  const [edit, setEdit] = useState<BoltEdit | null>(was)
  const faces = useMemo(() => (v?.faces ?? []).map((f) => FaceIdSchema.make(f)), [v])
  useEffect(() => {
    setPreview("panel", faces)
    return () => setPreview("panel", null)
  }, [faces, setPreview])
  if (v === null) return null
  const kind = CONNECTOR_KIND[v.command.kind]
  const update = (e: BoltEdit | null): CommandJson | null =>
    e === null ? null : { cmd: "item.update", id, patch: boltFields(e) }
  // OK sends only what differs from the bolt as the panel opened (changedOnly).
  const send = (() => {
    const now = update(edit)
    return now === null ? null : changedOnly(now, update(was))
  })()
  const ok = async () => (send === null ? null : exec(send, { quiet: true }))
  const geometryFaces = snap.geometry.status === "loaded" ? snap.geometry.faces : []
  return (
    <PropertiesPanel
      icon="link"
      title={v.label}
      about={kind.when}
      okDisabled={send === null}
      okReason={
        was === null ? "To change a spring or rigid link, remove it and add it again." : null
      }
      onOk={ok}
      onCancel={close}
    >
      <p className="text-xs text-pretty">{v.plain}.</p>
      {edit === null ? null : (
        <BoltFields
          edit={edit}
          onChange={setEdit}
          sizes={boltSizes(boltHole(v, geometryFaces), edit.size)}
        />
      )}
    </PropertiesPanel>
  )
}

/** A bolt's size, grade and preload, in the panel's one field layout. */
function BoltFields({
  edit,
  onChange,
  sizes,
}: {
  edit: BoltEdit
  onChange: (next: BoltEdit) => void
  sizes: readonly (typeof edit)["size"][]
}) {
  const strength = BOLT_GRADE[edit.grade].at(BOLT_SIZE[edit.size].d)
  return (
    <>
      <FieldRow label="Size" help="ISO metric coarse thread; the sizes the holes clear (ISO 273).">
        <ToggleGroup
          aria-label="Size"
          variant="outline"
          size="sm"
          className="flex-wrap"
          value={[edit.size]}
          onValueChange={(next: string[]) => {
            const s = next[0]
            if (s !== undefined && isBoltSize(s)) onChange({ ...edit, size: s })
          }}
        >
          {sizes.map((s) => (
            <ToggleGroupItem key={s} value={s} aria-label={s}>
              {s}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </FieldRow>
      <FieldRow label="Grade" help={strength.source}>
        <ToggleGroup
          aria-label="Grade"
          variant="outline"
          size="sm"
          className="flex-wrap"
          value={[edit.grade]}
          onValueChange={(next: string[]) => {
            const g = next[0]
            if (g !== undefined && isBoltGrade(g)) onChange({ ...edit, grade: g })
          }}
        >
          {BOLT_GRADES.map((g) => (
            <ToggleGroupItem key={g} value={g} aria-label={g}>
              {g}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </FieldRow>
      <UnitInput
        label="Preload"
        kind={FORCE_QUANTITY}
        value={edit.preload}
        placeholder="none"
        help={`The bolt's clamp force. The run tightens the bolt to it first, then applies the loads. Leave it empty for a bolt without preload; at most ${proofLoadWords(edit.size, edit.grade)}.`}
        refusal={preloadOver(edit)}
        onChange={(preload) => onChange({ ...edit, preload })}
      />
      <Button
        variant="link"
        size="sm"
        className="h-auto self-start px-0 text-xs"
        title="Shigley's rule for a reusable joint: tighten to 75% of the proof load. It fills the field; OK confirms it."
        onClick={() => onChange({ ...edit, preload: presetPreload(edit) })}
      >
        Use 75% of proof load ({formatNumber((0.75 * proofLoad(edit.size, edit.grade)) / 1000, 3)}{" "}
        kN)
      </Button>
    </>
  )
}
