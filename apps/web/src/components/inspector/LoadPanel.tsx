import {
  AXIS_LABELS,
  type AvailableLoadKind,
  type AxisLabel,
  LOAD_KIND,
  type LoadKind,
  type Vec3,
  isAvailable,
} from "@loadpath/contracts"
import { useState } from "react"
import { LOAD_STUDY } from "@loadpath/study"
import { loadCommand, type DirectionJson } from "../../lib/load-command"
import { LOAD_KIND_UI, LOAD_UI } from "../../lib/item-kinds"
import { parseField } from "../../lib/quantity"
import { resolveReference } from "../../lib/direction"
import { selectorToTokens, tokenFaces, tokensToSelector } from "../../lib/selection"
import { PatchFields, usePanelTarget } from "./PatchFields"
import { directionText, loadsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import type { Reference, Target } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { useDraft } from "../../state/use-draft"
import { changedOnly } from "../../lib/edit-command"
import { SelectionBox } from "@/components/common/SelectionBox"
import { UnitInput } from "@/components/common/UnitInput"
import { GroupRow } from "@/components/common/FieldRow"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { KindList, PropertiesPanel, Section, TextField } from "./PropertiesPanel"

/** The direction buttons in reading order: a column per axis, + above −. */
const AXIS_GRID: readonly AxisLabel[] = ["+X", "+Y", "+Z", "-X", "-Y", "-Z"]

/**
 * An axis the user picks, a vector an agent set (kept as is unless changed), or a direction taken
 * from the part: normal to a face, or along an edge or a hole's axis.
 */
type DirChoice = AxisLabel | "custom" | Reference["by"]

const isRefChoice = (v: string | undefined): v is Reference["by"] => v === "normal" || v === "along"

/** What the line under the direction buttons says while a reference is being picked. */
const PICK_HINT: Record<Reference["by"], string> = {
  normal: "Click a flat face on the part.",
  along: "Click a hole, or a flat face next to the edge.",
}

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
  // A kind this build cannot apply (a study a newer build wrote) opens as a force.
  const stored = c?.kind ?? opened.new ?? "force"
  const initialKind: AvailableLoadKind = isAvailable(stored, LOAD_KIND) ? stored : "force"
  const [kind, setKind] = useState<AvailableLoadKind>(initialKind)
  // A load normal to its faces written negative pulls (suction): show its size, Pull out chosen.
  const initialValue = c?.value ?? LOAD_UI[initialKind].defaultValue
  const suction =
    c !== undefined && LOAD_STUDY[c.kind].way === "normal" && initialValue.trim().startsWith("-")
  const [value, setValue] = useState(suction ? initialValue.trim().slice(1).trim() : initialValue)
  const initialDir: DirectionJson = c !== undefined && "direction" in c ? c.direction : "-Z"
  const custom: Vec3 | null = Array.isArray(initialDir) ? (initialDir as Vec3) : null
  const initialRef =
    typeof initialDir === "object" && !Array.isArray(initialDir) && !("0" in initialDir)
      ? "normal" in initialDir
        ? { by: "normal" as const, sel: initialDir.normal, reverse: initialDir.reverse === true }
        : "along" in initialDir
          ? { by: "along" as const, sel: initialDir.along, reverse: initialDir.reverse === true }
          : null
      : null
  const [dir, setDir] = useState<DirChoice>(
    initialRef !== null ? initialRef.by : typeof initialDir === "string" ? initialDir : "custom",
  )
  const [reversed, setReversed] = useState(suction || initialRef?.reverse === true)
  // The faces a direction from the part is taken from live on the editing mode, where a click on
  // the part can choose them (PartMesh) and leaving the editor drops them.
  const picked = useUi((s) => (s.mode.kind === "editing" ? (s.mode.reference ?? null) : null))
  // Until a choice is made here, an edited load's own reference is the one shown.
  const reference: Reference | null =
    picked ??
    (initialRef !== null && dir === initialRef.by
      ? { by: initialRef.by, tokens: selectorToTokens(initialRef.sel, snap), picking: false }
      : null)
  const setReference = useUi((s) => s.setReference)
  const [point, setPoint] = useState<[string, string, string]>(
    c !== undefined && "point" in c && Array.isArray(c.point)
      ? (c.point.map(String) as [string, string, string])
      : ["0", "0", "80"],
  )
  const [name, setName] = useState(item?.name ?? "")
  const [stressFree, setStressFree] = useState(
    c !== undefined && "reference" in c && typeof c.reference === "string" ? c.reference : null,
  )
  const pick = useUi((s) => s.pick)
  const setPick = useUi((s) => s.setPick)
  const close = useUi((s) => s.closeEditor)

  const ui = LOAD_UI[kind]
  // Where it acts and which way it pushes: study's words for the kind, as the session uses them.
  const { acts, way } = LOAD_STUDY[kind]
  const parsed = parseField(value, ui.quantity)
  const referenceText = ui.reference === undefined ? null : (stressFree ?? ui.reference.start)
  const referenceParsed = referenceText === null ? null : parseField(referenceText, ui.quantity)
  const { target, reason: patchReason } = usePanelTarget(snap, ui.patch)
  const needsFaces = acts !== "body"
  const pointVec: Vec3 = [Number(point[0]), Number(point[1]), Number(point[2])]
  const pointOk = acts !== "point" || pointVec.every((x) => Number.isFinite(x))
  const refSelector =
    isRefChoice(dir) && reference !== null && reference.by === dir
      ? tokensToSelector(reference.tokens)
      : null
  const turn = reversed ? { reverse: true } : {}
  const direction: DirectionJson =
    isRefChoice(dir) && refSelector !== null
      ? dir === "normal"
        ? { normal: refSelector, ...turn }
        : { along: refSelector, ...turn }
      : dir === "custom" && custom !== null
        ? reversed
          ? negate(custom)
          : custom
        : dir === "custom" || isRefChoice(dir)
          ? "-Z"
          : dir
  const resolved =
    isRefChoice(dir) && refSelector !== null ? resolveReference(direction, snap) : null
  const reason =
    needsFaces && !target
      ? (patchReason ?? "Pick the faces the load acts on.")
      : !parsed.ok || referenceParsed?.ok === false
        ? "Fix the value."
        : !pointOk
          ? "Enter the point in mm."
          : isRefChoice(dir) && refSelector === null
            ? dir === "normal"
              ? "Pick the face the load is normal to."
              : "Pick the edge or hole the load is along."
            : isRefChoice(dir) && resolved === null
              ? dir === "normal"
                ? "That face is not flat: pick a flat face."
                : "That has no axis or straight edge: pick a hole or an edge."
              : null

  // What OK sends; the part shows it as a draft until then (useDraft).
  const sent =
    reason || !parsed.ok
      ? null
      : ui.draft({
          value: parsed.text,
          reversed,
          target,
          faces: tokensToSelector(pick),
          direction,
          point: pointVec,
          reference: referenceParsed?.ok ? referenceParsed.text : null,
          name,
        })
  const command = sent ? loadCommand(item, sent) : null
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
          label={ui.faces.label}
          tone="load"
          tokens={pick}
          onChange={setPick}
          snapshot={snap}
          placeholder={ui.faces.placeholder}
        />
      ) : null}
      {ui.patch ? <PatchFields /> : null}
      <UnitInput
        label={ui.valueLabel}
        kind={ui.quantity}
        value={value}
        onChange={setValue}
        help={ui.help}
        // Only a physical constant is a default to reset to; other values are the user's.
        defaultValue={ui.resets ? ui.defaultValue : undefined}
      />
      {ui.reference !== undefined && referenceText !== null ? (
        <UnitInput
          label={ui.reference.label}
          help={ui.reference.help}
          kind={ui.quantity}
          value={referenceText}
          onChange={setStressFree}
          defaultValue={ui.reference.start}
        />
      ) : null}
      {way === "none" ? null : (
        <Section title="Direction">
          {way === "normal" ? (
            // It acts along each face's normal: the only choice is into the part or out of it.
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
                  setReference(null)
                } else if (isRefChoice(v[0])) {
                  // Taken from the part: the next click on it chooses the face or edge.
                  setDir(v[0])
                  setReversed(false)
                  setReference({ by: v[0], tokens: [], picking: true })
                } else if (custom !== null && (v[0] === "custom" || v[0] === "custom-reversed")) {
                  setDir("custom")
                  setReversed(v[0] === "custom-reversed")
                }
              }}
              className="grid w-full grid-cols-6 gap-1"
            >
              {AXIS_GRID.map((d) => (
                <ToggleGroupItem key={d} value={d} className="num col-span-2">
                  {d.replace("-", "−")}
                </ToggleGroupItem>
              ))}
              {custom !== null ? (
                <>
                  <ToggleGroupItem value="custom" className="num col-span-6">
                    {directionText(custom)}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="custom-reversed" className="num col-span-6">
                    {directionText(negate(custom))}
                  </ToggleGroupItem>
                </>
              ) : null}
              <ToggleGroupItem value="normal" className="col-span-3">
                Normal
              </ToggleGroupItem>
              <ToggleGroupItem value="along" className="col-span-3">
                Along
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {way !== "normal" && isRefChoice(dir) ? (
            <ReferenceRow
              by={dir}
              picking={reference?.picking === true}
              words={resolved?.words ?? null}
              reversed={reversed}
              onPick={() =>
                setReference({ by: dir, tokens: reference?.tokens ?? [], picking: true })
              }
              onReverse={() => setReversed((r) => !r)}
            />
          ) : null}
        </Section>
      )}
      {acts === "point" ? (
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

/**
 * A direction taken from the part, in words ("normal to the top of the base, into the part"),
 * with Pick (choose another face or edge by clicking it) and Reverse.
 */
function ReferenceRow(p: {
  by: Reference["by"]
  picking: boolean
  words: string | null
  reversed: boolean
  onPick: () => void
  onReverse: () => void
}) {
  const said = p.picking
    ? PICK_HINT[p.by]
    : p.words !== null
      ? `${p.words.charAt(0).toUpperCase()}${p.words.slice(1)}.`
      : // Nothing picked yet, or a pick that gives no direction (the footer says why).
        PICK_HINT[p.by]
  return (
    <div className="mt-2 flex items-center gap-1.5">
      <p className="min-w-0 flex-1 text-xs text-pretty" aria-live="polite">
        {said}
      </p>
      <Button variant="outline" size="sm" onClick={p.onPick} aria-pressed={p.picking}>
        Pick
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={p.onReverse}
        aria-pressed={p.reversed}
        disabled={p.words === null}
      >
        Reverse
      </Button>
    </div>
  )
}
