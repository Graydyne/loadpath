import {
  plotBarCss,
  RESULT_FIELD_PRESENTATION,
  type ColormapName,
  type PlotModel,
  type PlotNote,
} from "@loadpath/viewport"
import { Tip } from "@/components/common/Tip"

const BANDS = 10

/**
 * SolidWorks-style vertical legend, drawn from the shared plot model (the PNG renderer draws the
 * same one): the quantity in SolidWorks notation, ticks with the red end on top, a red yield arrow
 * and the model's notes underneath. Sits in the left overlay column, under the tree and above the
 * triad.
 */
export function Legend({
  model,
  colormap,
  banded,
  stale,
}: {
  model: PlotModel
  colormap: ColormapName
  banded: boolean
  stale: boolean
}) {
  // Bottom to top, through the model's bar colours (the PNG's bar too).
  const gradient = `linear-gradient(0deg, ${plotBarCss(model, colormap, banded ? BANDS : null)})`
  // The yield strength and the target factor of safety share one mark.
  const markers = [model.yield, model.target].filter((m) => m !== null)
  return (
    <figure
      data-side="left"
      className="dock corner-smooth panel-enter flex min-h-0 w-fit min-w-[160px] shrink flex-col gap-2.5 rounded-xl px-3 pt-2.5 pb-3"
      aria-label={`${model.heading} legend`}
    >
      {/* One title line; the plot name is on hover. */}
      <Tip label={RESULT_FIELD_PRESENTATION[model.field].plot} side="right">
        <figcaption className="shrink-0 text-xs font-medium whitespace-nowrap">
          {model.heading}
          {stale ? <span className="font-normal"> · out of date</span> : null}
        </figcaption>
      </Tip>
      {/* Takes what the overlay column leaves between the tree and the triad. */}
      <div className="relative flex h-[220px] min-h-[96px] shrink gap-2">
        <div
          className="w-3 rounded-[3px] [box-shadow:inset_0_0_0_1px_rgb(0_0_0/0.15)]"
          style={{ background: gradient }}
        />
        <ol className="relative flex-1">
          {model.ticks.map((tk) => (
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
      {model.notes.map((n) => (
        <p key={n.text} className="tnum flex shrink-0 items-center gap-1.5 text-caption">
          <NoteMark mark={n.mark} />
          <span className="whitespace-nowrap">{n.text}</span>
        </p>
      ))}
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
