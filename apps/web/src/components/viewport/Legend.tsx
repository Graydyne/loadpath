import {
  plotBarCss,
  plotName,
  type UserColormap,
  type PlotModel,
  type PlotNote,
  toCss,
  TWO_TONE,
} from "@loadpath/viewport"
import { STRESS_MODES, type StressMode } from "@loadpath/contracts"
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Tip } from "@/components/common/Tip"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ticksThatFit } from "@/lib/legend-ticks"

const BANDS = 10

const STRESS_LABEL: { readonly [M in StressMode]: string } = {
  averaged: "Averaged",
  element: "Element",
}

/** The stress legend's switch between averaged nodal values and element values. */
export interface StressSwitch {
  readonly value: StressMode
  readonly onChange: (mode: StressMode) => void
}

/**
 * SolidWorks-style vertical legend, drawn from the shared plot model (the PNG renderer draws the
 * same one): the quantity in SolidWorks notation, ticks with the red end on top, a red yield arrow
 * and the model's notes underneath. Sits in the left overlay column, under the tree and above the
 * triad.
 */
/** The bar's smallest height: room for the top, bottom and one middle tick. */
const BAR_FLOOR_PX = 96

/**
 * The legend's floor, read from its own layout: every child at its laid-out height (a wrapped
 * note, the "Out of date" line, the controls), the bar at BAR_FLOOR_PX, the gaps and padding.
 * min-content would count the bar's full 220px in a column flexbox, and a hand-written sum
 * drifts from the markup (it once counted one line per note and no stale line).
 */
export function legendFloorPx(figure: HTMLElement, bar: Element): number {
  const s = getComputedStyle(figure)
  const kids = [...figure.children].filter((k): k is HTMLElement => k instanceof HTMLElement)
  const heights = kids.map((k) => (k === bar ? BAR_FLOOR_PX : k.offsetHeight))
  const gaps = (parseFloat(s.rowGap) || 0) * Math.max(0, kids.length - 1)
  const padding = (parseFloat(s.paddingTop) || 0) + (parseFloat(s.paddingBottom) || 0)
  return Math.ceil(heights.reduce((a, b) => a + b, 0) + gaps + padding)
}

export function Legend({
  model,
  colormap,
  banded,
  stale,
  stress,
  options,
}: {
  model: PlotModel
  colormap: UserColormap
  banded: boolean
  stale: boolean
  /** Shown on the stress plot: averaged or element values. */
  stress?: StressSwitch
  /** The plot's options button (range, deformation, isolate), under everything else. */
  options?: ReactNode
}) {
  // Bottom to top, through the model's bar colours (the PNG's bar too).
  const gradient = `linear-gradient(0deg, ${plotBarCss(model, colormap, banded ? BANDS : null)})`
  // The yield strength and the target factor of safety share one mark.
  const markers = [model.yield, model.target].filter((m) => m !== null)
  // The bar gives way to the tree; its tick count follows its height (lib/legend-ticks).
  const bar = useRef<HTMLOListElement>(null)
  const [barPx, setBarPx] = useState(220)
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      if (e) setBarPx(e.contentRect.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The floor follows the children as laid out: re-read after every render and when the
  // figure's own size changes (a note wraps differently, a control appears).
  const figure = useRef<HTMLElement>(null)
  const barBox = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const fig = figure.current
    const box = barBox.current
    if (!fig || !box) return
    const fit = () => {
      fig.style.minHeight = `${legendFloorPx(fig, box)}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    for (const k of fig.children) if (k !== box) ro.observe(k)
    return () => ro.disconnect()
  })
  return (
    <figure
      data-side="left"
      ref={figure}
      // The left column's second panel: it gives way first (shrink-[400] against the tree's 1),
      // its bar compressing to 96px before the study tree above loses a row (legendFloorPx).
      // One width for every plot and state, so the column's edge never jumps (audit #25: 170, 183
      // and 233px); the longest SolidWorks title fits it.
      className="dock corner-smooth panel-enter flex w-[208px] shrink-[400] flex-col gap-2.5 rounded-xl px-3 pt-2.5 pb-3"
      aria-label={`${model.heading} legend`}
    >
      {/* One title line; the plot name is on hover. */}
      <Tip label={plotName(model.field)} side="right">
        <figcaption className="shrink-0 truncate text-xs font-medium">{model.heading}</figcaption>
      </Tip>
      {/* Takes what the overlay column leaves between the tree and the triad. */}
      <div ref={barBox} className="relative flex min-h-[96px] flex-[0_1_220px] gap-2">
        <div
          className="w-3 rounded-[3px] [box-shadow:inset_0_0_0_1px_rgb(0_0_0/0.15)]"
          style={{ background: gradient }}
        />
        <ol ref={bar} className="relative flex-1">
          {ticksThatFit(model.ticks, barPx).map((tk) => (
            <li
              key={tk.t}
              className="tnum absolute left-0 -translate-y-1/2 text-caption leading-none"
              style={{ top: `${(1 - tk.t) * 100}%` }}
            >
              {tk.label}
            </li>
          ))}
        </ol>
        {markers.map((m) =>
          m.where === "inside" ? (
            <div
              key={m.value}
              className="absolute inset-x-0 flex -translate-y-1/2 items-center"
              style={{ top: `${(1 - m.t) * 100}%` }}
              aria-hidden
            >
              <span className="h-[1.5px] w-3 bg-fail" />
              <span className="flex-1" />
              <YieldArrow />
            </div>
          ) : (
            <span
              key={m.value}
              className={`absolute left-[1px] ${m.where === "above" ? "-top-2 rotate-90" : "-bottom-2 -rotate-90"}`}
              aria-hidden
            >
              <YieldArrow />
            </span>
          ),
        )}
      </div>
      {/* Stale is its own line, not a suffix that widens the title. */}
      {stale ? <p className="shrink-0 text-caption">Out of date</p> : null}
      {model.notes.map((n) => (
        <p key={n.text} className="tnum flex shrink-0 items-start gap-1.5 text-caption">
          {/* On the note's first line when it wraps, not between its lines. */}
          <span className="flex h-lh shrink-0 items-center">
            <NoteMark mark={n.mark} />
          </span>
          <span className="min-w-0 text-pretty">{n.text}</span>
        </p>
      ))}
      {stress === undefined ? null : (
        <ToggleGroup
          aria-label="Stress values"
          variant="outline"
          size="sm"
          className="w-full shrink-0 *:flex-1"
          value={[stress.value]}
          onValueChange={(v: string[]) => {
            const next = STRESS_MODES.find((m) => m === v[0])
            if (next !== undefined) stress.onChange(next)
          }}
        >
          {STRESS_MODES.map((m) => (
            <ToggleGroupItem key={m} value={m}>
              {STRESS_LABEL[m]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {options}
    </figure>
  )
}

/** The mark that explains a note: the red arrow, the hatch swatch or the above-scale grey. */
function NoteMark({ mark }: { mark: PlotNote["mark"] }) {
  if (mark === "yield" || mark === "target") return <YieldArrow />
  if (mark === "hatch")
    return (
      <span className="size-2 shrink-0 rounded-[2px] bg-[repeating-linear-gradient(45deg,var(--vp-above)_0_2px,transparent_2px_4px)] ring-1 ring-[var(--vp-above)]" />
    )
  if (mark === "above")
    return <span className="size-2 shrink-0 rounded-[2px] bg-[var(--vp-above)]" />
  // The below-target view's two colours, the same table the part and the PNG are drawn from.
  if (mark === "below" || mark === "meets")
    return (
      <span
        className="size-2 shrink-0 rounded-[2px]"
        style={{ background: toCss(TWO_TONE[mark]) }}
      />
    )
  return null
}

/** SolidWorks marks the yield strength with a red arrow pointing at the scale; the target too. */
function YieldArrow() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" className="shrink-0" aria-hidden>
      <polygon points="0,4 10,0 10,8" fill="var(--fail)" />
    </svg>
  )
}
