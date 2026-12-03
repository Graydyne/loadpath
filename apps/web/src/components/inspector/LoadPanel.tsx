import { AXIS_LABELS, type AxisLabel, type LoadKind, type Vec3 } from "@loadpath/contracts"
import { useState } from "react"
import { loadCommand, type DirectionJson, type LoadDraft } from "../../lib/load-command"
import { parseField, type QuantityKind } from "../../lib/quantity"
import { tokensToSelector } from "../../lib/selection"
import { directionText, LOAD_TITLE, loadsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { SelectionBox } from "@/components/common/SelectionBox"
import { UnitInput } from "@/components/common/UnitInput"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { LOAD_ICON } from "../icons"
import { PropertiesPanel, Section, TextField } from "./PropertiesPanel"

const KINDS: readonly LoadKind[] = ["force", "pressure", "gravity", "bearing", "remote"]
const DEFAULTS: Record<LoadKind, string> = {
  force: "500 N",
  pressure: "1 MPa",
  gravity: "9.81 m/s^2",
  bearing: "1 kN",
  remote: "200 N",
}
/** What each kind's value field accepts: the same rules as load.add. */
const VALUE_KIND: Record<LoadKind, QuantityKind> = {
  force: { dimension: "force-or-mass", sign: "positive" },
  pressure: { dimension: "pressure", sign: "positive" },
  gravity: { dimension: "acceleration", sign: "positive" },
  bearing: { dimension: "force-or-mass", sign: "positive" },
  remote: { dimension: "force-or-mass", sign: "positive" },
}
const OPPOSITE: Record<AxisLabel, AxisLabel> = {
  "+X": "-X",
  "-X": "+X",
  "+Y": "-Y",
  "-Y": "+Y",
  "+Z": "-Z",
  "-Z": "+Z",
}

/** An axis the user picks, or a vector an agent set (kept as is unless changed). */
type DirChoice = AxisLabel | "custom"

const negate = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]]

export function LoadPanel({
  snap,
  itemId,
  preset,
}: {
  snap: StudySnapshot
  itemId?: string | undefined
  preset?: LoadKind | undefined
}) {
  const item = itemId ? loadsOf(snap).find((l) => l.id === itemId) : undefined
  const c = item?.command
  const initialKind = c?.kind ?? preset ?? "force"
  const [kind, setKind] = useState<LoadKind>(initialKind)
  // A pressure written negative is suction: show its size and tick "Reverse".
  const initialValue = c?.value ?? DEFAULTS[initialKind]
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
  const setUi = useUi((s) => s.set)
  const close = useUi((s) => s.closeEditor)

  const parsed = parseField(value, VALUE_KIND[kind])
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
      : reversed
        ? OPPOSITE[dir === "custom" ? "-Z" : dir]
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
      icon={LOAD_ICON[kind]}
      tone="load"
      title={item ? `Edit ${item.label}` : LOAD_TITLE[kind]}
      subtitle={item ? LOAD_TITLE[initialKind] : "Where the load acts, how big, which way."}
      okDisabled={reason !== null}
      okReason={reason}
      onOk={ok}
      onCancel={close}
    >
      {!item ? (
        <Section title="Type">
          <ToggleGroup
            aria-label="Load type"
            variant="outline"
            value={[kind]}
            onValueChange={(v: string[]) => {
              const k = v[0] as LoadKind | undefined
              if (!k) return
              setKind(k)
              setValue(DEFAULTS[k])
            }}
            className="grid w-full grid-cols-5 gap-1"
          >
            {KINDS.map((k) => {
              const IconC = LOAD_ICON[k]
              return (
                <ToggleGroupItem
                  key={k}
                  value={k}
                  aria-label={LOAD_TITLE[k]}
                  className="h-[54px] flex-col gap-0.5 px-1 text-caption leading-tight font-normal"
                >
                  <IconC size={22} className="size-[22px]! text-icon" />
                  {LOAD_TITLE[k].replace(" Load", "")}
                </ToggleGroupItem>
              )
            })}
          </ToggleGroup>
        </Section>
      ) : null}
      {needsFaces ? (
        <SelectionBox
          label={kind === "bearing" ? "Hole the pin pushes on" : "Faces the load acts on"}
          tone="load"
          tokens={pick}
          onChange={(t) => setUi({ pick: t })}
          snapshot={snap}
          placeholder={
            kind === "bearing" ? "Click a hole, or type hole3" : "Click faces, or type face.top…"
          }
        />
      ) : null}
      <UnitInput
        label={kind === "pressure" ? "Pressure" : kind === "gravity" ? "Acceleration" : "Force"}
        kind={VALUE_KIND[kind]}
        value={value}
        onChange={setValue}
        help={
          kind === "force"
            ? "Total force, spread over the faces. Units like N, kN or lbf; a mass such as 5 kg is taken as its weight."
            : kind === "pressure"
              ? "Pressure on the faces, in MPa, kPa, psi, bar…"
              : kind === "gravity"
                ? "Acceleration due to gravity."
                : kind === "bearing"
                  ? "Total bearing force."
                  : "Force at the point."
        }
        defaultValue={kind === "gravity" ? "9.81 m/s^2" : undefined}
      />
      <Section title="Direction">
        {kind === "pressure" ? (
          <p className="text-xs">
            {reversed
              ? "Normal to each face, pulling it out of the part (suction)."
              : "Normal to each face, pushing into the part."}
          </p>
        ) : (
          <ToggleGroup
            aria-label="Direction"
            variant="outline"
            size="sm"
            value={[dir]}
            onValueChange={(v: string[]) => {
              const d = AXIS_LABELS.find((a) => a === v[0])
              if (d) setDir(d)
              else if (v[0] === "custom" && custom !== null) setDir("custom")
            }}
            className="grid w-full grid-cols-3 gap-1"
          >
            {AXIS_LABELS.map((d) => (
              <ToggleGroupItem key={d} value={d} className="num">
                {d.replace("-", "−")}
              </ToggleGroupItem>
            ))}
            {custom !== null ? (
              <ToggleGroupItem value="custom" className="num col-span-3">
                {directionText(custom)}
              </ToggleGroupItem>
            ) : null}
          </ToggleGroup>
        )}
        <Field orientation="horizontal" className="mt-1">
          <Checkbox
            id="load-reverse"
            checked={reversed}
            onCheckedChange={(on) => setReversed(on)}
          />
          <FieldLabel htmlFor="load-reverse" className="text-xs font-normal">
            Reverse direction
          </FieldLabel>
        </Field>
      </Section>
      {kind === "remote" ? (
        // One row like every other field: the label, then x, y and z.
        <Field className="grid grid-cols-[7rem_repeat(3,minmax(0,1fr))] items-center gap-x-1.5">
          <FieldLabel className="text-xs font-normal text-dim">Point (mm)</FieldLabel>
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
        </Field>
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
