import { useState } from "react"
import type { SupportKind } from "@loadpath/contracts"
import { faceFits } from "@loadpath/study"
import { tokenFaces, tokensToSelector } from "../../lib/selection"
import { SUPPORT_KIND_UI, SUPPORT_UI } from "../../lib/item-kinds"
import { faceInfoMap, supportsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import type { Target } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { SelectionBox } from "@/components/common/SelectionBox"
import { KindList, PropertiesPanel, TextField } from "./PropertiesPanel"

/** What the faces must be, for a pick that fails the study's fit rule (study `faceFits`). */
const MISFIT: Readonly<Record<Exclude<SupportKind, "fixed">, string>> = {
  sliding: "Roller/Slider needs flat faces. For a hole, use Fixed Hinge.",
  pinned: "Fixed Hinge needs cylindrical faces such as holes.",
}

export function FixturePanel({
  snap,
  target: opened,
}: {
  snap: StudySnapshot
  target: Target<SupportKind>
}) {
  const item = supportsOf(snap).find((s) => s.id === opened.edit)
  // An item deleted while its editor was open edits as a new one of the same kind.
  const [kind, setKind] = useState<SupportKind>(item?.command.kind ?? opened.new ?? "fixed")
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setPick = useUi((s) => s.setPick)
  const close = useUi((s) => s.closeEditor)
  const target = tokensToSelector(pick)
  const faces = faceInfoMap(snap)
  const misfit =
    kind !== "fixed" &&
    tokenFaces(pick).some((id) => {
      const face = faces.get(id)
      return face !== undefined && !faceFits(kind, face)
    })
      ? MISFIT[kind]
      : null

  const ok = async () => {
    if (!target) return null
    return item
      ? exec(
          {
            cmd: "item.update",
            id: item.id,
            patch: { kind, target, ...(name && name !== item.name ? { name } : {}) },
          },
          { quiet: true },
        )
      : exec({ cmd: "support.add", kind, target, ...(name ? { name } : {}) }, { quiet: true })
  }

  return (
    <PropertiesPanel
      icon={SUPPORT_UI[kind].icon}
      tone="fixture"
      title={item ? `Edit ${item.label}` : SUPPORT_UI[kind].title}
      about={SUPPORT_UI[kind].tooltip}
      okDisabled={!target}
      okReason="Pick at least one face."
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
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        placeholder={item?.label ?? snap.nextLabels.support[kind]}
      />
    </PropertiesPanel>
  )
}
