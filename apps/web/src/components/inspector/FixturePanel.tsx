import { useState } from "react"
import {
  type AvailableSupportKind,
  type CommandJson,
  SUPPORT_KIND,
  type SupportKind,
  isAvailable,
} from "@loadpath/contracts"
import { faceFits } from "@loadpath/study"
import { tokenFaces } from "../../lib/selection"
import { SUPPORT_KIND_UI, SUPPORT_UI } from "../../lib/item-kinds"
import { faceInfoMap, supportsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import type { Target } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { useDraft } from "../../state/use-draft"
import { changedOnly } from "../../lib/edit-command"
import { SelectionBox } from "@/components/common/SelectionBox"
import { PatchFields, usePanelTarget } from "./PatchFields"
import { KindList, PropertiesPanel, TextField } from "./PropertiesPanel"

export function FixturePanel({
  snap,
  target: opened,
}: {
  snap: StudySnapshot
  target: Target<SupportKind>
}) {
  const item = supportsOf(snap).find((s) => s.id === opened.edit)
  // An item deleted while its editor was open edits as a new one of the same kind.
  // A kind this build cannot apply (a study a newer build wrote) opens as Fixed.
  const stored = item?.command.kind ?? opened.new ?? "fixed"
  const [kind, setKind] = useState<AvailableSupportKind>(
    isAvailable(stored, SUPPORT_KIND) ? stored : "fixed",
  )
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setPick = useUi((s) => s.setPick)
  const close = useUi((s) => s.closeEditor)
  const ui = SUPPORT_UI[kind]
  const { target, reason: patchReason } = usePanelTarget(snap, ui.patch)
  const faces = faceInfoMap(snap)
  // What the faces must be, for a pick that fails the study's fit rule (study `faceFits`).
  const misfit =
    ui.misfit !== null &&
    tokenFaces(pick).some((id) => {
      const face = faces.get(id)
      return face !== undefined && !faceFits(kind, face)
    })
      ? ui.misfit
      : null

  // What OK sends; the part shows it as a draft until then (useDraft).
  const command: CommandJson | null = !target
    ? null
    : item
      ? {
          cmd: "item.update",
          id: item.id,
          patch: { kind, target, ...(name ? { name } : {}) },
        }
      : { cmd: "support.add", kind, target, ...(name ? { name } : {}) }
  useDraft(command, tokenFaces(pick))

  // The command as the editor opened; OK sends only what differs from it (changedOnly).
  const sentAtOpen = useState(command)[0]
  const ok = async () => {
    if (command === null) return null
    const send = changedOnly(command, sentAtOpen)
    // Nothing changed here: close without a history entry (the session refuses an empty patch).
    if (send === null) {
      close()
      return null
    }
    return exec(send, { quiet: true })
  }

  return (
    <PropertiesPanel
      icon={ui.icon}
      tone="fixture"
      title={item ? `Edit ${item.label}` : ui.title}
      about={ui.tooltip}
      okDisabled={!target}
      okReason={patchReason ?? "Pick at least one face."}
      onOk={ok}
      onCancel={close}
    >
      <KindList
        label="Fixture type"
        kinds={SUPPORT_KIND_UI}
        value={kind}
        onChange={setKind}
        tone="fixture"
      />
      <SelectionBox
        label="Faces"
        tone="fixture"
        tokens={pick}
        onChange={setPick}
        snapshot={snap}
        placeholder="Click faces, or type hole1, holes.mount…"
        error={misfit}
      />
      {ui.patch ? <PatchFields /> : null}
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        placeholder={item?.label ?? snap.nextLabels.support[kind]}
      />
    </PropertiesPanel>
  )
}
