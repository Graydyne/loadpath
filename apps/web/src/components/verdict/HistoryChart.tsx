import { useState, type PointerEvent } from "react"
import { formatNumber } from "@loadpath/contracts"
import { durationWords } from "@loadpath/study"
import type { TemperatureHistory } from "../../lib/analysis-kinds"

const W = 288
const H = 132
/** Room for the y labels on the left, the end labels on the right and the time under the plot. */
const PAD = { left: 34, right: 52, top: 8, bottom: 18 }

const celsius = (v: number) => `${formatNumber(v, 3)} °C`

/**
 * A transient run's hottest and coldest point against time (docs/specs/study-types/08 §8): two
 * 2px lines named at their ends ("hottest", "coldest"), no legend box; the temperature limit as a
 * dashed 1px line in the secondary ink. Hovering reads the instant under the pointer.
 */
export function HistoryChart({
  history,
  limit,
}: {
  history: TemperatureHistory
  /** The temperature limit, °C, when the study sets one. */
  limit: { readonly value: number; readonly text: string } | null
}) {
  const [hover, setHover] = useState<number | null>(null)
  const points = history.points
  const first = points[0]
  const last = points.at(-1)
  if (first === undefined || last === undefined) return null
  const values = [...points.flatMap((p) => [p.max, p.min]), ...(limit ? [limit.value] : [])]
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const span = hi - lo || 1
  const end = Math.max(history.duration, last.time) || 1
  const x = (t: number) => PAD.left + (t / end) * (W - PAD.left - PAD.right)
  const y = (v: number) => PAD.top + (1 - (v - lo) / span) * (H - PAD.top - PAD.bottom)
  const line = (pick: (p: (typeof points)[number]) => number) =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.time)},${y(pick(p))}`).join(" ")
  const at = hover === null ? null : points[hover]
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const t = ((e.clientX - box.left) / box.width) * W
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(x(p.time) - t) < Math.abs(x(points[best]?.time ?? 0) - t)) best = i
    })
    setHover(best)
  }
  return (
    <figure className="grid gap-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="tnum w-full overflow-visible text-xs"
        role="img"
        aria-label={`Hottest point from ${celsius(first.max)} to ${celsius(last.max)} over ${durationWords(end)}; coldest from ${celsius(first.min)} to ${celsius(last.min)}.`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <line
          x1={PAD.left}
          x2={W - PAD.right}
          y1={H - PAD.bottom}
          y2={H - PAD.bottom}
          className="stroke-line"
        />
        <text x={PAD.left - 4} y={y(hi) + 3} textAnchor="end" className="fill-dim">
          {formatNumber(hi, 3)}°
        </text>
        <text x={PAD.left - 4} y={y(lo) + 3} textAnchor="end" className="fill-dim">
          {formatNumber(lo, 3)}°
        </text>
        <text x={PAD.left} y={H - 4} className="fill-dim">
          0 s
        </text>
        <text x={W - PAD.right} y={H - 4} textAnchor="end" className="fill-dim">
          {durationWords(end)}
        </text>
        {limit ? (
          <>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(limit.value)}
              y2={y(limit.value)}
              strokeDasharray="4 3"
              className="stroke-dim"
            />
            <text x={PAD.left + 4} y={y(limit.value) - 4} className="fill-dim">
              limit {limit.text}
            </text>
          </>
        ) : null}
        <path d={line((p) => p.min)} fill="none" strokeWidth={2} className="stroke-dim" />
        <path d={line((p) => p.max)} fill="none" strokeWidth={2} className="stroke-foreground" />
        <text x={x(last.time) + 4} y={y(last.max) + 3} className="fill-foreground">
          hottest
        </text>
        {/* Kept a line apart from "hottest" when the two ends meet. */}
        <text
          x={x(last.time) + 4}
          y={Math.max(y(last.min) + 3, y(last.max) + 14)}
          className="fill-foreground"
        >
          coldest
        </text>
        {at ? (
          <line
            x1={x(at.time)}
            x2={x(at.time)}
            y1={PAD.top}
            y2={H - PAD.bottom}
            className="stroke-dim"
          />
        ) : null}
      </svg>
      {/* The instant under the pointer, in words: the chart's hover readout. */}
      <figcaption className="tnum min-h-4 text-xs text-pretty" aria-live="polite">
        {at
          ? `At ${durationWords(at.time)}: hottest ${celsius(at.max)}, coldest ${celsius(at.min)}.`
          : `Hottest ${celsius(last.max)} at the end of ${durationWords(end)}.`}
      </figcaption>
    </figure>
  )
}
