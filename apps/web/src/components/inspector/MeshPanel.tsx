import { useState } from "react"
import { formatCount, formatNumber, type MeshPreset } from "@loadpath/contracts"
import { parseField } from "../../lib/quantity"
import { refinementsOf } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { UnitInput } from "@/components/common/UnitInput"
import { Button } from "@/components/ui/button"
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

/** Every preset, coarse to fine. Auto's size comes from the part (the last run's, when known). */
const STOPS: readonly { size: MeshPreset; label: string; mm: number | null }[] = [
  { size: "coarse", label: "Coarse", mm: 4 },
  { size: "auto", label: "Auto (recommended)", mm: null },
  { size: "fine", label: "Fine", mm: 1.25 },
]
const AUTO_STOP = 1

function estimate(volume: number, h: number) {
  const elements = Math.round(volume / (h ** 3 / 8.5))
  return formatCount(elements)
}

const LENGTH = { dimension: "length", sign: "positive" } as const

export function MeshPanel({ snap }: { snap: StudySnapshot }) {
  const cur = snap.mesh.size
  const isCustom = parseField(cur, LENGTH).ok
  const refinements = refinementsOf(snap)
  const [stop, setStop] = useState(() => {
    const at = STOPS.findIndex((s) => s.size === cur)
    return at < 0 ? AUTO_STOP : at
  })
  const [custom, setCustom] = useState(isCustom ? cur : "")
  const [advanced, setAdvanced] = useState(isCustom)
  const close = useUi((s) => s.closeEditor)
  const openEditor = useUi((s) => s.openEditor)
  const g = snap.geometry
  const volume = g.status === "loaded" ? g.bodies.reduce((a, b) => a + b.volume, 0) : 0
  const customParsed = custom ? parseField(custom, LENGTH) : null
  const preset = STOPS[stop] ?? STOPS[AUTO_STOP]
  const size: string = advanced && customParsed?.ok ? customParsed.text : (preset?.size ?? "auto")
  const h =
    advanced && customParsed?.ok
      ? Number.parseFloat(customParsed.internal)
      : (preset?.mm ?? snap.mesh.lastGlobalSize ?? 2)

  const ok = () => exec({ cmd: "mesh.set", size }, { quiet: true })
  return (
    <PropertiesPanel
      icon="mesh"
      title="Mesh"
      about="Second-order tetrahedra. Auto gives a trustworthy result for most parts."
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
          <div className="grid gap-1.5">
            <Slider
              min={0}
              max={STOPS.length - 1}
              step={1}
              value={stop}
              aria-label="Mesh density"
              onValueChange={(v) => setStop(typeof v === "number" ? v : (v[0] ?? AUTO_STOP))}
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              {STOPS.map((s, i) => (
                <span key={s.size} className={i === stop ? "font-medium text-foreground" : ""}>
                  {s.label}
                </span>
              ))}
            </div>
          </div>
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
              <Item key={r.id} size="xs" className="px-0">
                <ItemMedia>
                  <Icon name="mesh-control" size="md" className="text-icon" />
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
          onClick={() => openEditor({ kind: "refine", target: { new: "refine" } })}
        >
          <Icon name="plus" size="sm" data-icon="inline-start" /> Add mesh control
        </Button>
      </Section>
    </PropertiesPanel>
  )
}
