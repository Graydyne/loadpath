import { Plus } from "lucide-react"
import { formatCount, formatNumber } from "../../lib/format"
import { useState } from "react"
import type { MeshPreset } from "@loadpath/contracts"
import { parseField } from "../../lib/quantity"
import { refinementsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { MeshControlIcon, MeshIcon } from "../icons"
import { UnitInput } from "@/components/common/UnitInput"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Slider } from "@/components/ui/slider"
import { PropertiesPanel, Section } from "./PropertiesPanel"

const STOPS: readonly {
  size: Exclude<MeshPreset, "auto">
  label: string
  mm: number
}[] = [
  { size: "coarse", label: "Coarse", mm: 4 },
  { size: "medium", label: "Medium", mm: 2.6 },
  { size: "fine", label: "Fine", mm: 1.25 },
]

function estimate(volume: number, h: number) {
  const elements = Math.round(volume / (h ** 3 / 8.5))
  return formatCount(elements)
}

const LENGTH = { dimension: "length", sign: "positive" } as const

export function MeshPanel({ snap }: { snap: StudySnapshot }) {
  const cur = snap.mesh.size
  const isCustom = parseField(cur, LENGTH).ok
  const refinements = refinementsOf(snap)
  const [auto, setAuto] = useState(cur === "auto")
  const [stop, setStop] = useState(
    Math.max(
      0,
      STOPS.findIndex((s) => s.size === cur),
    ),
  )
  const [custom, setCustom] = useState(isCustom ? cur : "")
  const [advanced, setAdvanced] = useState(isCustom)
  const close = useUi((s) => s.closeEditor)
  const openEditor = useUi((s) => s.openEditor)
  const g = snap.geometry
  const volume = g.status === "loaded" ? g.bodies.reduce((a, b) => a + b.volume, 0) : 0
  const customParsed = custom ? parseField(custom, LENGTH) : null
  const size: string =
    advanced && customParsed?.ok
      ? customParsed.text
      : auto
        ? "auto"
        : (STOPS[stop]?.size ?? "medium")
  const h =
    advanced && customParsed?.ok
      ? Number.parseFloat(customParsed.internal)
      : auto
        ? (snap.mesh.lastGlobalSize ?? 2)
        : (STOPS[stop]?.mm ?? 2.6)

  const ok = () => exec({ cmd: "mesh.set", size }, { quiet: true })
  return (
    <PropertiesPanel
      icon={MeshIcon}
      title="Mesh"
      subtitle="Second-order tetrahedra. Auto gives a trustworthy result for most parts."
      okDisabled={advanced && !!custom && !customParsed?.ok}
      okReason="Fix the element size."
      onOk={ok}
      onCancel={close}
    >
      {advanced ? (
        <div className="flex flex-col gap-2">
          <UnitInput
            label="Element size"
            help="Global element size, used everywhere a mesh control does not set one."
            kind={LENGTH}
            value={custom}
            onChange={setCustom}
            placeholder="1.5 mm"
          />
          <Button
            variant="link"
            size="xs"
            className="h-auto self-start px-0"
            onClick={() => setAdvanced(false)}
          >
            Use a density instead
          </Button>
        </div>
      ) : (
        <Section title="Density">
          <Field orientation="horizontal">
            <Checkbox id="mesh-auto" checked={auto} onCheckedChange={(c) => setAuto(c)} />
            <FieldLabel htmlFor="mesh-auto" className="font-normal">
              Let Loadpath choose (recommended)
            </FieldLabel>
          </Field>
          {/* Auto picks the size itself, so the density slider shows only when it is off. */}
          {auto ? null : (
            <div className="grid gap-1.5">
              <Slider
                min={0}
                max={2}
                step={1}
                value={stop}
                aria-label="Mesh density"
                onValueChange={(v) => setStop(typeof v === "number" ? v : (v[0] ?? 1))}
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                {STOPS.map((s, i) => (
                  <span key={s.size} className={i === stop ? "font-medium text-foreground" : ""}>
                    {s.label}
                  </span>
                ))}
              </div>
            </div>
          )}
          <Button
            variant="link"
            size="xs"
            className="h-auto self-start px-0"
            onClick={() => setAdvanced(true)}
          >
            Set the element size exactly
          </Button>
        </Section>
      )}
      {/* The estimate as one sentence, not a figure in the section heading. */}
      {/* A sentence in the UI font; only the figures are tabular. */}
      <p className="text-xs">
        About <span className="tnum">{formatNumber(h, 3)} mm</span>,{" "}
        <span className="tnum">{estimate(volume, h)}</span> elements.
      </p>
      <Section title="Mesh controls">
        {refinements.length > 0 ? (
          <ItemGroup className="gap-1">
            {refinements.map((r) => (
              <Item key={r.id} variant="outline" size="xs">
                <ItemMedia>
                  <MeshControlIcon size={15} className="text-icon" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{r.label}</ItemTitle>
                </ItemContent>
                <ItemActions className="num text-xs">{r.command.size}</ItemActions>
              </Item>
            ))}
          </ItemGroup>
        ) : (
          <p className="text-xs">
            Smaller elements where stress changes fast, such as holes and fillets.
          </p>
        )}
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => openEditor({ kind: "refine" })}
        >
          <Plus data-icon="inline-start" /> Add mesh control
        </Button>
      </Section>
    </PropertiesPanel>
  )
}
