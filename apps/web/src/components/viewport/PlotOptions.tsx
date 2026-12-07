import { formatNumber, type ResultField } from "@loadpath/contracts"
import { RESULT_FIELD_PRESENTATION, type PlotModel } from "@loadpath/viewport"
import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { parseRange, parseScale } from "@/lib/plot-options"
import { useUi } from "../../state/ui-store"

/*
 * The legend's options: its range, the safety factor's below-target view, the deformation scale
 * and outline, and the isolate view. Each writes the same UI state view.set does, through
 * lib/plot-options' parsers, so a typed value is checked by the contract schemas first.
 */

type RangeMode = "auto" | "limit" | "set"
type ScaleMode = "auto" | "true" | "set"

/** The "limit" range in the words of the field's limit. */
const LIMIT_WORD = { yield: "To yield", yieldBothWays: "± yield", target: "To target" } as const

/** One labelled row: the label names the control beside it. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium">{label}</span>
      {children}
    </div>
  )
}

/** A segmented choice: one item per option, the chosen one pressed. */
function Choice<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: V
  options: readonly (readonly [V, string])[]
  onChange: (v: V) => void
}) {
  return (
    <ToggleGroup
      aria-label={label}
      variant="outline"
      size="sm"
      className="w-full *:flex-1"
      value={[value]}
      onValueChange={(v: string[]) => {
        const next = options.find(([o]) => o === v[0])
        if (next !== undefined) onChange(next[0])
      }}
    >
      {options.map(([o, text]) => (
        <ToggleGroupItem key={o} value={o}>
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** The plot's legend range: automatic, ended at yield (or the target), or typed. */
function RangeRow({ model, plot }: { model: PlotModel; plot: ResultField }) {
  const range = useUi((s) => s.ranges[plot] ?? "auto")
  const setRange = useUi((s) => s.setRange)
  const limit = RESULT_FIELD_PRESENTATION[model.field].limit
  const typed = typeof range === "object"
  const [mode, setMode] = useState<RangeMode>(typed ? "set" : range)
  const [min, setMin] = useState(typed && range.min !== undefined ? formatNumber(range.min) : "")
  const [max, setMax] = useState(typed && range.max !== undefined ? formatNumber(range.max) : "")
  const [error, setError] = useState<string | null>(null)
  const apply = () => {
    const parsed = parseRange(min, max)
    if ("error" in parsed) setError(parsed.error)
    else {
      setError(null)
      setRange(parsed.range)
    }
  }
  const options: (readonly [RangeMode, string])[] = [
    ["auto", "Automatic"],
    ...(limit === null ? [] : [["limit", LIMIT_WORD[limit]] as const]),
    ["set", "Set"],
  ]
  return (
    <Row label="Legend range">
      <Choice
        label="Legend range"
        value={mode}
        options={options}
        onChange={(m) => {
          setMode(m)
          if (m !== "set") setRange(m)
        }}
      />
      {mode === "set" ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            apply()
          }}
        >
          <Input
            aria-label="Legend min"
            placeholder={formatNumber(model.range.min)}
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            aria-invalid={error !== null}
          />
          <Input
            aria-label="Legend max"
            placeholder={formatNumber(model.range.max)}
            inputMode="decimal"
            value={max}
            onChange={(e) => setMax(e.target.value)}
            aria-invalid={error !== null}
          />
          <Button type="submit" size="sm" variant="outline">
            Apply
          </Button>
        </form>
      ) : null}
      {error === null ? null : <p className="text-caption text-fail">{error}</p>}
    </Row>
  )
}

/** How far the deformed shape is drawn, and the undeformed outline over it. */
function DeformRow() {
  const scale = useUi((s) => s.deformScale)
  const setScale = useUi((s) => s.setDeformScale)
  const undeformed = useUi((s) => s.undeformed)
  const toggle = useUi((s) => s.toggle)
  const [mode, setMode] = useState<ScaleMode>(
    scale === "auto" ? "auto" : scale === 1 ? "true" : "set",
  )
  const [text, setText] = useState(
    typeof scale === "number" && scale !== 1 ? formatNumber(scale) : "",
  )
  const [error, setError] = useState<string | null>(null)
  return (
    <Row label="Deformation scale">
      <Choice
        label="Deformation scale"
        value={mode}
        options={[
          ["auto", "Automatic"],
          ["true", "True scale"],
          ["set", "Set"],
        ]}
        onChange={(m) => {
          setMode(m)
          if (m === "auto") setScale("auto")
          if (m === "true") setScale(1)
        }}
      />
      {mode === "set" ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            const parsed = parseScale(text)
            if ("error" in parsed) setError(parsed.error)
            else {
              setError(null)
              setScale(parsed.scale)
            }
          }}
        >
          <Input
            aria-label="Deformation factor"
            placeholder="×"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={error !== null}
          />
          <Button type="submit" size="sm" variant="outline">
            Apply
          </Button>
        </form>
      ) : null}
      {error === null ? null : <p className="text-caption text-fail">{error}</p>}
      <label className="flex items-center gap-2 text-xs">
        <Checkbox checked={undeformed} onCheckedChange={() => toggle("undeformed")} />
        Outline the undeformed shape
      </label>
    </Row>
  )
}

export function PlotOptions({
  model,
  plot,
  deformed,
  defaultOpen = false,
}: {
  model: PlotModel
  /** The plot the person chose (the stress switch and below-target view are drawn variants). */
  plot: ResultField
  /** The deformed shape is showing, so its scale and outline apply. */
  deformed: boolean
  /** Opens with the panel showing (the gallery's open state). */
  defaultOpen?: boolean
}) {
  const fos = useUi((s) => s.fos)
  const setFos = useUi((s) => s.setFos)
  const isolate = useUi((s) => s.isolate)
  const toggle = useUi((s) => s.toggle)
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="w-full shrink-0" />}>
        Plot options
      </PopoverTrigger>
      <PopoverContent side="right" align="end" className="flex w-[260px] flex-col gap-3">
        {plot === "safetyFactor" ? (
          <Row label="Show">
            <Choice
              label="Safety factor view"
              value={fos}
              options={[
                ["contour", "Contour"],
                ["belowTarget", "Below target"],
              ]}
              onChange={setFos}
            />
          </Row>
        ) : null}
        {model.scheme === "twoTone" ? null : <RangeRow key={plot} model={model} plot={plot} />}
        {deformed ? <DeformRow /> : null}
        {model.excluded === null ? null : (
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={isolate} onCheckedChange={() => toggle("isolate")} />
            Dim all but the sharp corners
          </label>
        )}
      </PopoverContent>
    </Popover>
  )
}
