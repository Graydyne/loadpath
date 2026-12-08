import { useState } from "react"
import { type CommandJson, formatNumber } from "@loadpath/contracts"
import { tokenFaces, tokensToSelector } from "../../lib/selection"
import { parseField } from "../../lib/quantity"
import { refinementsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import type { Target } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { useDraft } from "../../state/use-draft"
import { changedOnly } from "../../lib/edit-command"
import { SelectionBox } from "@/components/common/SelectionBox"
import { UnitInput } from "@/components/common/UnitInput"
import { PropertiesPanel, TextField } from "./PropertiesPanel"

const LENGTH = { dimension: "length", sign: "positive" } as const

export function RefinePanel({
  snap,
  target: opened,
}: {
  snap: StudySnapshot
  target: Target<"refine">
}) {
  const item = refinementsOf(snap).find((r) => r.id === opened.edit)
  const [size, setSize] = useState(item?.command.size ?? "0.8 mm")
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setPick = useUi((s) => s.setPick)
  const close = useUi((s) => s.closeEditor)
  const target = tokensToSelector(pick)
  const parsed = parseField(size, LENGTH)
  const reason = !target ? "Pick faces to refine." : !parsed.ok ? "Fix the size." : null
  // What OK sends; the part shows it as a draft until then (useDraft).
  const command: CommandJson | null =
    reason || !target || !parsed.ok
      ? null
      : item
        ? {
            cmd: "item.update",
            id: item.id,
            patch: { target, size: parsed.text, ...(name ? { name } : {}) },
          }
        : { cmd: "mesh.refine", target, size: parsed.text, ...(name ? { name } : {}) }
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
      icon="mesh-control"
      title={item ? `Edit ${item.label}` : "Mesh Control"}
      about="Smaller elements on the faces you pick."
      okDisabled={reason !== null}
      okReason={reason}
      onOk={ok}
      onCancel={close}
    >
      <SelectionBox
        label="Faces to refine"
        tokens={pick}
        onChange={setPick}
        snapshot={snap}
        placeholder="Click faces, or type hole1…"
      />
      <UnitInput
        label="Element size"
        kind={LENGTH}
        value={size}
        onChange={setSize}
        help="Element size on these faces. Smaller than the global size refines them."
        defaultValue={
          snap.mesh.lastGlobalSize !== null
            ? `${formatNumber(snap.mesh.lastGlobalSize, 3)} mm`
            : undefined
        }
      />
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        placeholder={item?.label ?? snap.nextLabels.refine}
      />
    </PropertiesPanel>
  )
}
