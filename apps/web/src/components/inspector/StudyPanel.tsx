import { Plus } from "lucide-react"
import { useState } from "react"
import { parseField } from "../../lib/quantity"
import { studyName } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { SettingsTargetIcon } from "../icons"
import { UnitInput } from "@/components/common/UnitInput"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { PropertiesPanel, TextField } from "./PropertiesPanel"

const LENGTH = { dimension: "length", sign: "positive" } as const

/**
 * Study name and the targets the verdict judges against. A target that is not set is a button
 * that adds it; study.set cannot clear a target, so a set one has no remove control.
 */
export function StudyPanel({ snap }: { snap: StudySnapshot }) {
  const s = snap.criteria
  const [name, setName] = useState(studyName(snap))
  const [hasTarget, setHasTarget] = useState(s.targetSafetyFactor !== null)
  const [target, setTarget] = useState(String(s.targetSafetyFactor ?? 2))
  const [hasDisp, setHasDisp] = useState(s.maxDisplacement !== null)
  const [disp, setDisp] = useState(s.maxDisplacement?.text ?? "0.5 mm")
  const close = useUi((st) => st.closeEditor)
  const t = Number(target)
  const targetOk = !hasTarget || (target.trim() !== "" && Number.isFinite(t) && t >= 1)
  const dispParsed = parseField(disp, LENGTH)
  const dispOk = !hasDisp || dispParsed.ok
  const ok = async () => {
    if (!targetOk || !dispOk) return null
    return exec(
      {
        cmd: "study.set",
        ...(name.trim() && name.trim() !== studyName(snap) ? { name: name.trim() } : {}),
        ...(hasTarget ? { targetSafetyFactor: t } : {}),
        ...(hasDisp && dispParsed.ok ? { maxDisplacement: dispParsed.text } : {}),
      },
      { quiet: true },
    )
  }
  return (
    <PropertiesPanel
      icon={SettingsTargetIcon}
      title="Targets"
      subtitle="What the part must survive. The verdict judges results against these."
      okDisabled={!targetOk || !dispOk}
      okReason="Fix the targets."
      onOk={ok}
      onCancel={close}
    >
      <TextField label="Study name" value={name} onChange={setName} />
      <div className="flex flex-col gap-2">
        {hasTarget ? (
          <>
            <TextField mono label="Safety factor" value={target} onChange={setTarget} />
            {!targetOk ? (
              <FieldError className="ml-[calc(7rem+0.5rem)] text-xs">
                Use 1 or more; 2 is common for static parts.
              </FieldError>
            ) : null}
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => setHasTarget(true)}
          >
            <Plus data-icon="inline-start" /> Add a safety factor target
          </Button>
        )}
        {hasDisp ? (
          <UnitInput
            label="Max displacement"
            help="Largest allowed movement anywhere on the part."
            kind={LENGTH}
            value={disp}
            onChange={setDisp}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => setHasDisp(true)}
          >
            <Plus data-icon="inline-start" /> Add a displacement limit
          </Button>
        )}
      </div>
    </PropertiesPanel>
  )
}
