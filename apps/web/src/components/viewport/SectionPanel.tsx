import {
  type ClipNormal,
  type PlacedClip,
  formatNumber,
  sectionAxis,
  sectionFacing,
} from "@loadpath/contracts"
import { clipNormal, clipPlane, extentAlong, movePlane } from "@loadpath/viewport"
import { Icon } from "@/components/icon"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Slider } from "@/components/ui/slider"
import { Spinner } from "@/components/ui/spinner"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useUi } from "../../state/ui-store"

const AXES = ["X", "Y", "Z"] as const
type Axis = (typeof AXES)[number]

/** Whether the volume that fills the cut face is here, on its way, or missing. */
export type SectionVolume = "none" | "loading" | "ready" | "failed"

const normalOf = (axis: Axis, flipped: boolean): ClipNormal =>
  `${flipped ? "-" : "+"}${axis}` as ClipNormal

/** The same section seen from the other side: the plane stays, the removed side swaps. */
export const flipped = (clip: PlacedClip): PlacedClip => ({
  ...clip,
  normal:
    typeof clip.normal === "string"
      ? normalOf(clip.normal.slice(1) as Axis, !clip.normal.startsWith("-"))
      : [-clip.normal[0], -clip.normal[1], -clip.normal[2]],
})

/** Square to an axis: through the same point when there is one (still "the weakest spot"). */
export const squareTo = (clip: PlacedClip, axis: Axis): PlacedClip => {
  const minus = typeof clip.normal === "string" ? clip.normal.startsWith("-") : false
  const normal = normalOf(axis, minus)
  return clip.through === undefined
    ? { normal }
    : {
        normal,
        through: clip.through,
        ...(clip.label === undefined ? {} : { label: clip.label }),
      }
}

/** Where the plane is, short enough for beside the slider: "z = 10 mm", "12 mm along (0.71, 0, 0.71)". */
const readout = (clip: PlacedClip, offset: number): string => {
  const axis = sectionAxis(clip)
  if (axis === null) return `${formatNumber(offset)} mm along ${sectionFacing(clip)}`
  const n = clipNormal(clip)
  return `${axis} = ${formatNumber((n[0] + n[1] + n[2]) * offset)} mm`
}

/**
 * The section's controls, above the view bar: the axis the plane is square to (none for a
 * slanted one, a face's plane), where it cuts (dragged along its normal across the part), which
 * side is cut away, and close. The same section view.set takes, so what an agent sets moves these.
 */
export function SectionPanel({
  clip,
  positions,
  volume,
}: {
  clip: PlacedClip
  /** The drawn skin, whose extent the slider spans. */
  positions: Float32Array
  volume: SectionVolume
}) {
  const setClip = useUi((s) => s.setClip)
  const plane = clipPlane(clip, positions)
  const [lo, hi] = extentAlong(positions, plane.normal)
  const axis = sectionAxis(clip)?.toUpperCase() as Axis | undefined
  const step = Math.max((hi - lo) / 200, 1e-6)
  return (
    <div
      role="group"
      aria-label="Section"
      data-side="bottom"
      className="float corner-smooth panel-enter pointer-events-auto absolute bottom-16 left-1/2 z-10 flex w-[440px] -translate-x-1/2 flex-col gap-1.5 rounded-xl px-2 py-1.5"
    >
      <div className="flex h-8 items-center gap-2">
        <ToggleGroup
          aria-label="Cut square to"
          variant="outline"
          size="sm"
          value={axis === undefined ? [] : [axis]}
          onValueChange={(v: string[]) => {
            const next = AXES.find((a) => a === v[0])
            if (next !== undefined) setClip(squareTo(clip, next))
          }}
        >
          {AXES.map((a) => (
            <ToggleGroupItem key={a} value={a} aria-label={`Cut across ${a}`}>
              {a}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Slider
          className="flex-1"
          min={lo}
          max={hi}
          step={step}
          value={plane.offset}
          aria-label="Where the section cuts"
          onValueChange={(v) =>
            setClip(movePlane(plane, typeof v === "number" ? v : (v[0] ?? plane.offset)))
          }
        />
        <span className="tnum min-w-[92px] shrink-0 text-right text-xs whitespace-nowrap">
          {readout(clip, plane.offset)}
        </span>
        <Separator orientation="vertical" className="h-5 self-center" />
        <Tip label="Cut away the other side" side="top">
          <Toggle
            aria-label="Cut away the other side"
            pressed={plane.normal[0] + plane.normal[1] + plane.normal[2] < 0}
            onPressedChange={() => setClip(flipped(clip))}
            className="size-7 rounded-full text-dim"
          >
            <Icon name="flip" size="md" />
          </Toggle>
        </Tip>
        <Tip label="Close the section" side="top">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close the section"
            onClick={() => setClip(null)}
            className="size-7 rounded-full text-dim"
          >
            <Icon name="x" size="md" />
          </Button>
        </Tip>
      </div>
      {volume === "ready" ? null : (
        <p role="status" className="flex items-center gap-1.5 px-1 text-xs">
          {volume === "loading" ? (
            <>
              <Spinner label="Loading the inside of the part" /> Loading the inside of the part.
            </>
          ) : volume === "failed" ? (
            "Could not load the inside of the part, so the cut face is open."
          ) : (
            "This run has no volume field, so the cut face is open. Run the study again to fill it."
          )}
        </p>
      )}
    </div>
  )
}
