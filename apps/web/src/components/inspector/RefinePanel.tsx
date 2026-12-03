import { useState } from "react"
import { formatNumber } from "../../lib/format"
import { tokensToSelector } from "../../lib/selection"
import { parseField } from "../../lib/quantity"
import { refinementsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { MeshControlIcon } from "../icons"
import { SelectionBox } from "@/components/common/SelectionBox"
import { UnitInput } from "@/components/common/UnitInput"
import { PropertiesPanel, TextField } from "./PropertiesPanel"

const LENGTH = { dimension: "length", sign: "positive" } as const

export function RefinePanel({
  snap,
  itemId,
}: {
  snap: StudySnapshot
  itemId?: string | undefined
}) {
  const item = itemId ? refinementsOf(snap).find((r) => r.id === itemId) : undefined
  const [size, setSize] = useState(item?.command.size ?? "0.8 mm")
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setUi = useUi((s) => s.set)
  const close = useUi((s) => s.closeEditor)
  const target = tokensToSelector(pick)
  const parsed = parseField(size, LENGTH)
  const reason = !target ? "Pick faces to refine." : !parsed.ok ? "Fix the size." : null
  const ok = async () => {
    if (reason || !target || !parsed.ok) return null
    return item
      ? exec(
          {
            cmd: "item.update",
            id: item.id,
            patch: { target, size: parsed.text, ...(name && name !== item.name ? { name } : {}) },
          },
          { quiet: true },
        )
      : exec(
          { cmd: "mesh.refine", target, size: parsed.text, ...(name ? { name } : {}) },
          { quiet: true },
        )
  }
  return (
    <PropertiesPanel
      icon={MeshControlIcon}
      title={item ? `Edit ${item.label}` : "Mesh Control"}
      subtitle="Smaller elements on the faces you pick."
      okDisabled={reason !== null}
      okReason={reason}
      onOk={ok}
      onCancel={close}
    >
      <SelectionBox
        label="Faces to refine"
        tokens={pick}
        onChange={(t) => setUi({ pick: t })}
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
