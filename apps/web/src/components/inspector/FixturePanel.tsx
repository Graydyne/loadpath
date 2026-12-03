import { useState } from "react"
import type { SupportKind } from "@loadpath/contracts"
import { faceFits } from "@loadpath/study"
import { tokenFaces, tokensToSelector } from "../../lib/selection"
import { SUPPORT_TITLE, faceInfoMap, supportsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { SUPPORT_ICON } from "../icons"
import { SelectionBox } from "@/components/common/SelectionBox"
import { FieldError } from "@/components/ui/field"
import { RadioGroup } from "@/components/ui/radio-group"
import { ChoiceCard, PropertiesPanel, Section, TextField } from "./PropertiesPanel"

const KINDS: readonly { kind: SupportKind; detail: string }[] = [
  { kind: "fixed", detail: "No movement at all. Use for bolted or welded faces." },
  { kind: "sliding", detail: "Slides in its plane, can't move through it." },
  { kind: "pinned", detail: "Turns about a hole's axis, nothing else." },
]

/** What the faces must be, for a pick that fails the study's fit rule (study `faceFits`). */
const MISFIT: Readonly<Record<Exclude<SupportKind, "fixed">, string>> = {
  sliding: "Roller/Slider needs flat faces. For a hole, use Fixed Hinge.",
  pinned: "Fixed Hinge needs cylindrical faces such as holes.",
}

export function FixturePanel({
  snap,
  itemId,
  preset,
}: {
  snap: StudySnapshot
  itemId?: string | undefined
  preset?: SupportKind | undefined
}) {
  const item = itemId ? supportsOf(snap).find((s) => s.id === itemId) : undefined
  const [kind, setKind] = useState<SupportKind>(item?.command.kind ?? preset ?? "fixed")
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setUi = useUi((s) => s.set)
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
      icon={SUPPORT_ICON[kind]}
      tone="fixture"
      title={item ? `Edit ${item.label}` : SUPPORT_TITLE[kind]}
      subtitle={KINDS.find((k) => k.kind === kind)?.detail}
      okDisabled={!target}
      okReason="Pick at least one face."
      onOk={ok}
      onCancel={close}
    >
      <Section title="Type">
        <RadioGroup
          aria-label="Fixture type"
          value={kind}
          onValueChange={(v) => setKind(v as SupportKind)}
          className="gap-1.5"
        >
          {KINDS.map((k) => (
            <ChoiceCard
              key={k.kind}
              value={k.kind}
              icon={SUPPORT_ICON[k.kind]}
              title={SUPPORT_TITLE[k.kind]}
            />
          ))}
        </RadioGroup>
      </Section>
      <SelectionBox
        label="Faces to hold"
        tone="fixture"
        tokens={pick}
        onChange={(t) => setUi({ pick: t })}
        snapshot={snap}
        placeholder="Click faces, or type hole1, holes.mount…"
      />
      {misfit === null ? null : <FieldError className="-mt-3 text-xs">{misfit}</FieldError>}
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        placeholder={item?.label ?? snap.nextLabels.support[kind]}
      />
    </PropertiesPanel>
  )
}
