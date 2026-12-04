import { AXIS_LABELS, type AxisLabel, type LoadKind, type Vec3 } from "@loadpath/contracts"
import { useState } from "react"
import { loadCommand, type DirectionJson, type LoadDraft } from "../../lib/load-command"
import { LOAD_KIND_UI, LOAD_UI } from "../../lib/item-kinds"
import { parseField } from "../../lib/quantity"
import { tokensToSelector } from "../../lib/selection"
import { directionText, loadsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import type { Target } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { SelectionBox } from "@/components/common/SelectionBox"
import { UnitInput } from "@/components/common/UnitInput"
import { GroupRow } from "@/components/common/FieldRow"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { KindList, PropertiesPanel, Section, TextField } from "./PropertiesPanel"

/** The direction buttons in reading order: a column per axis, + above −. */
const AXIS_GRID: readonly AxisLabel[] = ["+X", "+Y", "+Z", "-X", "-Y", "-Z"]

/** An axis the user picks, or a vector an agent set (kept as is unless changed). */
type DirChoice = AxisLabel | "custom"

const negate = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]]

export function LoadPanel({
  snap,
  target: opened,
}: {
  snap: StudySnapshot
  target: Target<LoadKind>
}) {
  const item = loadsOf(snap).find((l) => l.id === opened.edit)
  const c = item?.command
  const initialKind = c?.kind ?? opened.new ?? "force"
  const [kind, setKind] = useState<LoadKind>(initialKind)
  // A pressure written negative is suction: show its size, with Pull out chosen.
  const initialValue = c?.value ?? LOAD_UI[initialKind].defaultValue
  const suction = c?.kind === "pressure" && initialValue.trim().startsWith("-")
  const [value, setValue] = useState(suction ? initialValue.trim().slice(1).trim() : initialValue)
  const initialDir = c !== undefined && "direction" in c ? c.direction : "-Z"
  const custom: Vec3 | null = typeof initialDir === "string" ? null : initialDir
  const [dir, setDir] = useState<DirChoice>(typeof initialDir === "string" ? initialDir : "custom")
  const [reversed, setReversed] = useState(suction)
  const [point, setPoint] = useState<[string, string, string]>(
    c?.kind === "remote" ? (c.point.map(String) as [string, string, string]) : ["0", "0", "80"],
  )
  const [name, setName] = useState(item?.name ?? "")
  const pick = useUi((s) => s.pick)
  const setPick = useUi((s) => s.setPick)
  const close = useUi((s) => s.closeEditor)

  const ui = LOAD_UI[kind]
  const parsed = parseField(value, ui.quantity)
  const target = tokensToSelector(pick)
  const needsFaces = kind !== "gravity"
  const pointVec: Vec3 = [Number(point[0]), Number(point[1]), Number(point[2])]
  const pointOk = kind !== "remote" || pointVec.every((x) => Number.isFinite(x))
  const reason =
    needsFaces && !target
      ? "Pick the faces the load acts on."
      : !parsed.ok
        ? "Fix the value."
        : !pointOk
          ? "Enter the point in mm."
          : null
  const direction: DirectionJson =
    dir === "custom" && custom !== null
      ? reversed
        ? negate(custom)
        : custom
      : dir === "custom"
        ? "-Z"
        : dir

  const draft = (text: string): LoadDraft | null => {
    if (kind === "gravity") return { kind, value: text, direction, name }
    if (!target) return null
    if (kind === "pressure") return { kind, value: reversed ? `-${text}` : text, target, name }
    if (kind === "remote") return { kind, value: text, target, direction, point: pointVec, name }
    return { kind, value: text, target, direction, name }
  }

  const ok = async () => {
    if (reason || !parsed.ok) return null
    const d = draft(parsed.text)
    return d ? exec(loadCommand(item, d), { quiet: true }) : null
  }

  return (
    <PropertiesPanel
      icon={ui.icon}
      tone="load"
      title={item ? `Edit ${item.label}` : ui.title}
      about={item ? LOAD_UI[initialKind].title : "Where the load acts, how big, which way."}
      okDisabled={reason !== null}
      okReason={reason}
      onOk={ok}
      onCancel={close}
    >
      {!item ? (
        <KindList
          label="Load type"
          kinds={LOAD_KIND_UI}
          value={kind}
          onChange={(k) => {
            setKind(k)
            setValue(LOAD_UI[k].defaultValue)
          }}
          tone="load"
        />
      ) : null}
      {needsFaces ? (
        <SelectionBox
          label={kind === "bearing" ? "Hole" : "Faces"}
          tone="load"
          tokens={pick}
          onChange={setPick}
          snapshot={snap}
          placeholder={
            kind === "bearing" ? "Click a hole, or type hole3" : "Click faces, or type face.top…"
          }
        />
      ) : null}
      <UnitInput
        label={ui.valueLabel}
        kind={ui.quantity}
        value={value}
        onChange={setValue}
        help={ui.help}
        // Only gravity has a physical default to reset to; other values are the user's.
        defaultValue={kind === "gravity" ? ui.defaultValue : undefined}
      />
      <Section title="Direction">
        {kind === "pressure" ? (
          // Pressure acts along each face's normal: the only choice is into the part or out of it.
          <ToggleGroup
            aria-label="Direction"
            variant="outline"
            size="sm"
            value={[reversed ? "pull" : "push"]}
            onValueChange={(v: string[]) => {
              if (v[0] === "push" || v[0] === "pull") setReversed(v[0] === "pull")
            }}
            className="grid w-full grid-cols-2 gap-1"
          >
            <ToggleGroupItem value="push">Push in</ToggleGroupItem>
            <ToggleGroupItem value="pull">Pull out</ToggleGroupItem>
          </ToggleGroup>
        ) : (
          // Axes by column (X, Y, Z), sign by row, so each ± pair sits one above the other.
          <ToggleGroup
            aria-label="Direction"
            variant="outline"
            size="sm"
            value={[dir === "custom" && reversed ? "custom-reversed" : dir]}
            onValueChange={(v: string[]) => {
              const d = AXIS_LABELS.find((a) => a === v[0])
              if (d) {
                setDir(d)
                setReversed(false)
              } else if (custom !== null && (v[0] === "custom" || v[0] === "custom-reversed")) {
                setDir("custom")
                setReversed(v[0] === "custom-reversed")
              }
            }}
            className="grid w-full grid-cols-3 gap-1"
          >
            {AXIS_GRID.map((d) => (
              <ToggleGroupItem key={d} value={d} className="num">
                {d.replace("-", "−")}
              </ToggleGroupItem>
            ))}
            {custom !== null ? (
              <>
                <ToggleGroupItem value="custom" className="num col-span-3">
                  {directionText(custom)}
                </ToggleGroupItem>
                <ToggleGroupItem value="custom-reversed" className="num col-span-3">
                  {directionText(negate(custom))}
                </ToggleGroupItem>
              </>
            ) : null}
          </ToggleGroup>
        )}
      </Section>
      {kind === "remote" ? (
        // One row like every other field: the label, then x, y and z.
        <GroupRow label="Point (mm)">
          <div className="grid grid-cols-3 gap-1.5">
            {(["x", "y", "z"] as const).map((axis, i) => (
              <Input
                key={axis}
                aria-label={`Point ${axis} (mm)`}
                placeholder={axis}
                inputMode="decimal"
                spellCheck={false}
                value={point[i] ?? "0"}
                aria-invalid={!Number.isFinite(Number(point[i]))}
                onChange={(e) =>
                  setPoint(
                    (p) =>
                      p.map((x, j) => (j === i ? e.target.value : x)) as [string, string, string],
                  )
                }
                className="num h-7 px-2"
              />
            ))}
          </div>
        </GroupRow>
      ) : null}
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        placeholder={item?.label ?? snap.nextLabels.load[kind]}
      />
    </PropertiesPanel>
  )
}
