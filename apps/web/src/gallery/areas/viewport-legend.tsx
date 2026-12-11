import { SINGULAR_LINE } from "@loadpath/viewport"
import { _roots, Canvas } from "@react-three/fiber"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import {
  legendFormat,
  legendRange,
  plotModel,
  type PlotInput,
  type PlotModel,
  type UserColormap,
} from "@loadpath/viewport"
import { CalloutLabel, type CalloutSide } from "@/components/viewport/Callouts"
import { HoverLabel, type HoverLabelRef } from "@/components/viewport/HoverLabel"
import { Legend } from "@/components/viewport/Legend"
import { PlotOptions } from "@/components/viewport/PlotOptions"
import { viewportColors } from "@/components/viewport/theme-colors"
import { ViewCube } from "@/components/viewport/ViewCube"
import { Viewport } from "@/components/viewport/Viewport"
import { CompareView } from "@/components/viewport/CompareView"
import { ViewToolbar } from "@/components/viewport/ViewToolbar"
import { SectionPanel, type SectionVolume } from "@/components/viewport/SectionPanel"
import { ListForm } from "@/components/results/ListDialog"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import type { CommandJson, FaceId, PlacedClip, ResultsListed } from "@loadpath/contracts"
import type { Editor } from "../../state/editor"
import { formatNumber, type StressMode } from "@loadpath/contracts"
import { placeLabels } from "../../lib/label-layout"
import type { Plot } from "../../lib/plot"
import type { Callout } from "../../lib/probe"
import { geometryNames } from "../../lib/study-view"
import { refresh as refreshSession, useSession } from "../../state/session-store"
import { useUi, type UiSeed } from "../../state/ui-store"
import { BRACKET_SETUP, mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/*
 * Every state of the result legend, the callouts pinned to the part, the hover label, the view
 * toolbar and cube, and the whole viewport with an agent at work. Legends are built from plain
 * ranges (the edge ranges exercise the shared `legendFormat`); the viewport entries run the mock
 * session, so they draw what the app draws.
 */

/**
 * An entry's id, component and state, written as literals at each call site:
 * test/gallery-coverage.test.ts reads them from the source.
 */
interface Head<C extends string> {
  readonly id: string
  readonly component: C
  readonly state: string
}

interface FieldSpec {
  readonly plot: Plot
  readonly min: number
  readonly max: number
  readonly yieldValue?: number
  readonly excludedPeak?: number
}

/**
 * The shared plot model for the legend alone: two trusted vertices at the range's ends, and one
 * excluded vertex holding the singular peak when there is one.
 */
/** The person's plot options, as the viewport passes them to the model. */
type ViewOptions = Pick<PlotInput, "range" | "undeformed" | "isolate" | "belowTarget">

function field(
  s: FieldSpec,
  deformation: PlotInput["deformation"],
  view: ViewOptions = {},
): PlotModel {
  const values = Float32Array.of(
    s.min,
    s.max,
    ...(s.excludedPeak === undefined ? [] : [s.excludedPeak]),
  )
  const common = {
    values,
    positions: new Float32Array(values.length * 3),
    yieldStrength: s.yieldValue ?? null,
    targetSafetyFactor: 2,
    extremes: [],
    deformation,
    ...view,
  }
  return s.plot === "displacement" ||
    s.plot === "meshQuality" ||
    s.plot === "temperature" ||
    s.plot === "heatFlux"
    ? plotModel({ ...common, field: s.plot, trusted: null })
    : plotModel({
        ...common,
        field: s.plot,
        trusted: Uint8Array.from(values, (_, i) => (i < 2 ? 1 : 0)),
        singularities:
          s.excludedPeak === undefined
            ? []
            : [
                {
                  at: [0, 0, 0] as const,
                  name: "a sharp corner",
                  stress: { first: 118, refined: s.excludedPeak },
                },
              ],
      })
}

const legend = (
  head: Head<"Legend" | "PlotOptions">,
  spec: FieldSpec,
  opts: {
    banded?: boolean
    stale?: boolean
    colormap?: UserColormap
    /** The deformed shape's scale; null for the undeformed shape. */
    deformation?: PlotInput["deformation"]
    /** The stress plot's averaged/element switch, as the viewport shows it. */
    stress?: StressMode
    view?: ViewOptions
    /** The plot options button, and whether its panel is open. */
    options?: "closed" | "open"
  } = {},
): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 220,
  render: () => (
    <div className="viewport-bg relative flex h-[340px] flex-col p-3">
      <Legend
        model={field(
          spec,
          opts.deformation === undefined ? { scale: 47.6, auto: true } : opts.deformation,
          opts.view,
        )}
        colormap={opts.colormap ?? "rainbow"}
        banded={opts.banded ?? false}
        stale={opts.stale ?? false}
        {...(opts.stress === undefined
          ? {}
          : { stress: { value: opts.stress, onChange: () => undefined } })}
        {...(opts.options === undefined
          ? {}
          : {
              options: (
                <PlotOptions
                  model={field(spec, null, opts.view)}
                  plot={
                    spec.plot === "belowTarget"
                      ? "safetyFactor"
                      : spec.plot === "vonMisesElement" || spec.plot === "meshQuality"
                        ? "vonMises"
                        : spec.plot
                  }
                  deformed={opts.deformation !== null}
                  defaultOpen={opts.options === "open"}
                />
              ),
            })}
      />
    </div>
  ),
})

const STRESS = { plot: "vonMises", min: 6.1, max: 274.1 } as const

/** A callout drawn where the projector would put it, on the viewport background. */
/** A pinned callout and where its dot sits in the 360×200 frame. */
type PinnedCallout = readonly [Callout, { readonly x: number; readonly y: number }]

/**
 * Callouts at fixed anchors, their sides chosen by the viewport's own label layout
 * (lib/label-layout `placeLabels`), so the gallery shows what the scene would: never overlapping.
 */
function Pinned({ callouts }: { callouts: readonly PinnedCallout[] }) {
  const frame = useRef<HTMLDivElement>(null)
  const [sides, setSides] = useState<readonly CalloutSide[] | null>(null)
  useLayoutEffect(() => {
    const el = frame.current
    if (el === null) return
    const boxes = [...el.children].map((c) => c.lastElementChild)
    const labels = callouts.map(([, at], i) => {
      const box = boxes[i]
      return {
        ...at,
        w: box instanceof HTMLElement ? box.offsetWidth : 0,
        h: box instanceof HTMLElement ? box.offsetHeight : 0,
        visible: true,
      }
    })
    setSides(placeLabels(labels, { width: el.clientWidth, height: el.clientHeight }))
  }, [callouts])
  return (
    <div ref={frame} className="viewport-bg relative h-[200px] overflow-hidden">
      {callouts.map(([c, at], i) => (
        <CalloutLabel
          key={c.key}
          callout={c}
          side={sides?.[i] ?? NE}
          style={{ transform: `translate(${at.x}px, ${at.y}px)` }}
        />
      ))}
    </div>
  )
}

const callout = (key: string, label: string, text: string, tone: Callout["tone"] = "normal") =>
  ({ key, label, text, at: [0, 0, 0], shift: [0, 0, 0], tone }) as const satisfies Callout

const stressFormat = legendFormat(legendRange(STRESS.min, STRESS.max))
const NE: CalloutSide = { x: "e", y: "n" }
/** Dot positions in the callout frame, spread as a part's hot spots would be. */
const AT_A = { x: 40, y: 170 }
const AT_B = { x: 330, y: 60 }
const AT_C = { x: 230, y: 120 }

const callouts = (head: Head<"Callouts">, list: Parameters<typeof Pinned>[0]["callouts"]) =>
  ({
    ...head,
    area: "viewport-legend",
    width: 360,
    render: () => <Pinned callouts={list} />,
  }) satisfies GalleryEntry

/** The hover label over a named face of the sample bracket. */
function Hovered() {
  const ref = useRef<HoverLabelRef>({ el: null })
  return (
    <div className="viewport-bg relative h-[60px]">
      <HoverLabel labelRef={ref} />
    </div>
  )
}

/**
 * Seeds from the UI store's defaults: the store persists, so a toggle set by one entry's frame
 * would otherwise show up in the next one.
 */
function Seed({ setup, children }: { setup: () => Promise<void> | void; children: ReactNode }) {
  return (
    <Seeded
      setup={() => {
        const { theme } = useUi.getState()
        useUi.setState({ ...useUi.getInitialState(), theme })
        return setup()
      }}
    >
      {children}
    </Seeded>
  )
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const drawn = () => {
  const canvases = [...document.querySelectorAll("canvas")]
  return (
    canvases.length > 0 &&
    canvases.every((c) => (_roots.get(c)?.store.getState().gl.info.render.frame ?? 0) >= 1)
  )
}

/**
 * Holds the page's ready flag until every canvas on the page has drawn a frame (shaders
 * compile slowly in software GL), then `ms` more for overlays placed from those frames. A fixed
 * wait alone left some frames blank: the shot ran before R3F's first render.
 */
async function canvasesDrawn(ms: number) {
  for (let i = 0; i < 300 && !drawn(); i++) await sleep(50)
  await sleep(ms)
}
const Settle = ({ ms }: { ms: number }) => <Seeded setup={() => canvasesDrawn(ms)}>{null}</Seeded>

const toolbar = (head: Head<"ViewToolbar">, setup: () => Promise<void>): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 480,
  render: () => (
    <Seed setup={setup}>
      <div className="viewport-bg relative h-[64px]">
        <ViewToolbar />
      </div>
    </Seed>
  ),
})

const setUi = (patch: UiSeed) => useUi.setState(patch)

/** An item panel open with `command` as its draft, its selection box holding `faces`. */
const openDraft = (editor: Editor, command: CommandJson, faces: readonly FaceId[]) =>
  setUi({
    mode: { kind: "editing", editor, draft: { command, faces } },
    pick: faces.map((face) => ({ kind: "face", face })),
  })

/** The sample bracket with an item panel open on `on`, its draft `command` not yet applied. */
const drafting = async (editor: Editor, command: CommandJson, on: string) => {
  await mockStudy()
  const snap = useSession.getState().snapshot
  const faces = (
    snap ? (geometryNames(snap).find((n) => n.name === on)?.faces ?? []) : []
  ) as FaceId[]
  openDraft(editor, command, faces)
}

function Cube() {
  const theme = useUi((s) => s.theme)
  return (
    <div className="viewport-bg relative size-[160px]">
      <Canvas orthographic frameloop="demand" gl={{ alpha: true, preserveDrawingBuffer: true }}>
        <ViewCube colors={viewportColors(theme).cube} margin={[80, 80]} />
      </Canvas>
      <Settle ms={300} />
    </div>
  )
}

const viewport = (head: Head<"Viewport">, setup: () => Promise<void>): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 960,
  render: () => (
    <Seed setup={setup}>
      <div className="relative h-[600px] overflow-hidden">
        <Viewport layout="beside" />
        <Settle ms={300} />
      </div>
    </Seed>
  ),
})

/** The compare view in place of the 3D view, as the workspace mounts it. */
/** `draws: false` for a state with no runs to draw: no canvas ever appears to wait for. */
const compare = (
  head: Head<"CompareView">,
  setup: () => Promise<void>,
  { draws = true }: { readonly draws?: boolean } = {},
): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 960,
  render: () => (
    <Seed setup={setup}>
      <div className="relative h-[600px] overflow-hidden">
        <CompareView layout="beside" />
        {draws ? <Settle ms={300} /> : null}
      </div>
    </Seed>
  ),
})

const DIFFERENT_MESHES =
  "The two runs have different meshes (2,410 and 5,982 nodes), so their values cannot be subtracted node by node. Compare them side by side."

/** Two runs of the bracket, 500 N then 1000 N, compared; `reason` stands in for a mesh change. */
const ranTwice = async (mode: "side-by-side" | "difference", reason?: string) => {
  const client = await mockStudy({ run: true })
  const maya = { kind: "human", name: "Maya" } as const
  await client.execute({ cmd: "item.update", id: "load-1", patch: { value: "1000 N" } }, maya)
  await client.execute({ cmd: "study.run" }, maya)
  await refreshSession()
  if (reason !== undefined) {
    const snap = useSession.getState().snapshot
    const p = snap?.previousResults
    if (snap && p)
      useSession.setState({
        snapshot: {
          ...snap,
          previousResults: {
            ...p,
            comparison: { ...p.comparison, sameMesh: false, differenceUnavailable: reason },
          },
        },
      })
  }
  setUi({ compare: mode })
  for (let i = 0; i < 100 && useSession.getState().previous === null; i++) await sleep(30)
}

/** Under-held setups whose free motions the viewport shows while their problem row is hovered. */
const FREE_MOTION = [
  {
    id: "viewport-free-slide",
    state: "free motion: a slide between two rollers",
    supports: [
      { cmd: "support.add", kind: "sliding", target: "face.bottom" },
      { cmd: "support.add", kind: "sliding", target: "face.-X" },
    ],
  },
  {
    id: "viewport-free-turn",
    state: "free motion: a turn about the pinned hole",
    supports: [{ cmd: "support.add", kind: "pinned", target: "hole1" }],
  },
  {
    id: "viewport-free-slides-and-turn",
    state: "free motion: slides and a turn on a roller",
    supports: [{ cmd: "support.add", kind: "sliding", target: "face.bottom" }],
  },
] as const

const ran = async (targetSafetyFactor?: number) => {
  await mockStudy({
    run: true,
    ...(targetSafetyFactor === undefined
      ? {}
      : { commands: [...BRACKET_SETUP, { cmd: "study.set", targetSafetyFactor }] }),
  })
  // The result blobs load after the snapshot; wait for the scene the viewport draws.
  for (let i = 0; i < 100 && useSession.getState().results === null; i++) await sleep(30)
}

/** A 100 x 60 x 20 mm block's corners: the extent the section slider spans. */
const BLOCK = Float32Array.of(0, 0, 0, 100, 60, 20)

const section = (
  head: Head<"SectionPanel">,
  clip: PlacedClip,
  volume: SectionVolume,
): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 480,
  render: () => (
    <div className="viewport-bg relative h-[140px]">
      <SectionPanel clip={clip} positions={BLOCK} volume={volume} />
    </div>
  ),
})

/** Lamé's thick cylinder (bore 50 mm, outside 100 mm, 100 MPa) through its wall at 45°. */
function lameList(points: number, outside: number): ResultsListed {
  const a = (100 * 50 ** 2) / (100 ** 2 - 50 ** 2)
  const rows = Array.from({ length: points }, (_, i) => {
    const d = (i * (50 + outside)) / (points - 1) - outside
    const r = 50 + d
    const at = [r * Math.SQRT1_2, r * Math.SQRT1_2, 10]
    const lead = [d + outside, ...at]
    if (r < 50) return [...lead, null, null, null, null]
    const hoop = a * (1 + 100 ** 2 / r ** 2)
    const radial = a * (1 - 100 ** 2 / r ** 2)
    const vm = Math.sqrt(hoop * hoop + radial * radial - hoop * radial)
    return [...lead, vm, hoop, (0.0468 * 50) / r, true]
  })
  const dropped = rows.filter((r) => r[4] === null).length
  return {
    over: "path",
    format: "json",
    count: points,
    columns: [
      { key: "distance", label: "distance", unit: "mm" },
      { key: "x", label: "x", unit: "mm" },
      { key: "y", label: "y", unit: "mm" },
      { key: "z", label: "z", unit: "mm" },
      { key: "vonMises", label: "von Mises", unit: "MPa" },
      { key: "principalMax", label: "principal max", unit: "MPa" },
      { key: "displacement", label: "displacement", unit: "mm" },
      { key: "trusted", label: "trusted", unit: "" },
    ],
    notes:
      dropped === 0
        ? []
        : [`${dropped} of ${points} points lie outside the part: their cells are empty.`],
    rows,
  }
}

const list = (head: Head<"ListDialog">, listed: ResultsListed | null): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 960,
  render: () => (
    <div style={{ height: 760 }}>
      <Dialog open>
        <DialogContent className="sm:max-w-[820px]">
          <ListForm initial={listed} />
        </DialogContent>
      </Dialog>
    </div>
  ),
})

export const entries: GalleryEntry[] = [
  // Section view controls.
  section(
    { id: "section-panel-ready", component: "SectionPanel", state: "ready, cut across Z" },
    { normal: "+Z", at: 10 },
    "ready",
  ),
  section(
    { id: "section-panel-flipped", component: "SectionPanel", state: "ready, flipped, across X" },
    { normal: "-X" },
    "ready",
  ),
  section(
    {
      id: "section-panel-weakest",
      component: "SectionPanel",
      state: "ready, through the weakest spot, across Y",
    },
    { normal: "+Y", through: [80, 12, 20], label: "the weakest spot" },
    "ready",
  ),
  section(
    {
      id: "section-panel-slanted",
      component: "SectionPanel",
      state: "ready, a slanted plane, no axis pressed",
    },
    { normal: [1, 0, 1], through: [50, 30, 10] },
    "ready",
  ),
  section(
    {
      id: "section-panel-loading",
      component: "SectionPanel",
      state: "loading, the inside of the part",
    },
    { normal: "+Y", at: 30 },
    "loading",
  ),
  section(
    {
      id: "section-panel-no-volume",
      component: "SectionPanel",
      state: "none, a run without a volume field",
    },
    { normal: "+Z" },
    "none",
  ),
  section(
    { id: "section-panel-failed", component: "SectionPanel", state: "failed to load the volume" },
    { normal: "+Z" },
    "failed",
  ),
  // The results table.
  list({ id: "list-dialog-empty", component: "ListDialog", state: "before listing" }, null),
  list(
    { id: "list-dialog-table", component: "ListDialog", state: "table through a wall" },
    lameList(11, 0),
  ),
  list(
    { id: "list-dialog-outside", component: "ListDialog", state: "points outside the part" },
    lameList(11, 20),
  ),

  // Legend, one per plot.
  legend(
    { id: "legend-von-mises", component: "Legend", state: "vonMises" },
    { ...STRESS, yieldValue: 200 },
  ),
  // The stress plot's switch: averaged nodal values (every reported number) or element values,
  // which sit at or above them at a hot spot.
  legend(
    {
      id: "legend-von-mises-averaged",
      component: "Legend",
      state: "vonMises, averaged, with the stress switch",
    },
    { ...STRESS, yieldValue: 200, excludedPeak: 412.6 },
    { stress: "averaged" },
  ),
  legend(
    {
      id: "legend-von-mises-element",
      component: "Legend",
      state: "vonMisesElement, element values, with the stress switch",
    },
    { plot: "vonMisesElement", min: 6.4, max: 301.8, yieldValue: 200, excludedPeak: 488.3 },
    { stress: "element" },
  ),
  legend(
    {
      id: "legend-error",
      component: "Legend",
      state: "error, relative indicator, singular corner hatched",
    },
    { plot: "error", min: 0.0021, max: 0.214, excludedPeak: 1.37 },
  ),
  // A plastic run's equivalent plastic strain, in percent: zero where the part stays elastic.
  legend(
    {
      id: "legend-plastic-strain",
      component: "Legend",
      state: "plasticStrain, percent, singular corner hatched",
    },
    { plot: "plasticStrain", min: 0, max: 0.41, excludedPeak: 3.2 },
  ),
  legend(
    { id: "legend-displacement", component: "Legend", state: "displacement" },
    { plot: "displacement", min: 0, max: 0.4127 },
  ),
  // A heat solve's plots: temperature with Max and Min, heat flux with its peak.
  legend(
    { id: "legend-temperature", component: "Legend", state: "temperature, steady" },
    { plot: "temperature", min: 21.3, max: 84.2 },
  ),
  legend(
    { id: "legend-heat-flux", component: "Legend", state: "heatFlux, steady" },
    { plot: "heatFlux", min: 4.1, max: 1820 },
  ),
  // Element quality of a mesh made on its own: low is poor, as for a factor of safety.
  legend(
    { id: "legend-mesh-quality", component: "Legend", state: "meshQuality, none poor" },
    { plot: "meshQuality", min: 0.31, max: 1 },
  ),
  legend(
    {
      id: "legend-mesh-quality-poor",
      component: "Legend",
      state: "meshQuality, poor elements, scale from 0",
    },
    { plot: "meshQuality", min: 0.04, max: 1 },
  ),
  legend(
    { id: "legend-safety-factor", component: "Legend", state: "safetyFactor, fails target 2" },
    { plot: "safetyFactor", min: 1.44, max: 3.5 },
  ),
  legend(
    {
      id: "legend-safety-factor-passes",
      component: "Legend",
      state: "safetyFactor, passes target 2, values above the scale",
    },
    { plot: "safetyFactor", min: 5.58, max: 40 },
  ),
  // Markers and notes.
  legend(
    { id: "legend-no-yield", component: "Legend", state: "vonMises, no yield marker" },
    STRESS,
  ),
  legend(
    { id: "legend-yield-above", component: "Legend", state: "vonMises, yield above scale" },
    {
      plot: "vonMises",
      min: 0.0077,
      max: 120,
      yieldValue: 276,
    },
  ),
  legend(
    { id: "legend-yield-below", component: "Legend", state: "vonMises, yield below scale" },
    { ...STRESS, min: 40, yieldValue: 4 },
  ),
  legend(
    { id: "legend-hatched", component: "Legend", state: "vonMises, hatched singular regions" },
    {
      ...STRESS,
      max: 96.2,
      yieldValue: 276,
      excludedPeak: 118.8,
    },
  ),
  legend(
    {
      id: "legend-hatched-long",
      component: "Legend",
      state: "vonMises, hatched peak with a long value: the note wraps inside the legend",
    },
    { ...STRESS, max: 96.2, yieldValue: 276, excludedPeak: 123456.7 },
  ),
  legend(
    { id: "legend-banded", component: "Legend", state: "vonMises, banded" },
    { ...STRESS, yieldValue: 200 },
    { banded: true },
  ),
  legend({ id: "legend-turbo", component: "Legend", state: "vonMises, turbo colormap" }, STRESS, {
    colormap: "turbo",
  }),
  legend({ id: "legend-stale", component: "Legend", state: "vonMises, out of date" }, STRESS, {
    stale: true,
  }),
  // Edge ranges for the shared formatter. Loadpath plots no stress components yet, so the signed
  // ranges are shown on the von Mises legend to exercise the format.
  legend(
    { id: "legend-tiny", component: "Legend", state: "vonMises: tiny range, 100 to 100.001" },
    {
      plot: "vonMises",
      min: 100,
      max: 100.001,
    },
  ),
  legend(
    { id: "legend-small", component: "Legend", state: "displacement: range below 1e-3" },
    {
      plot: "displacement",
      min: 0,
      max: 0.0005,
    },
  ),
  legend(
    { id: "legend-huge", component: "Legend", state: "vonMises: huge range, 0 to 1e5" },
    { plot: "vonMises", min: 0, max: 1e5 },
  ),
  legend(
    { id: "legend-negative", component: "Legend", state: "vonMises: negative range" },
    { plot: "vonMises", min: -80, max: -20 },
  ),
  legend(
    { id: "legend-symmetric", component: "Legend", state: "vonMises: symmetric range" },
    { plot: "vonMises", min: -50, max: 50 },
  ),
  legend(
    { id: "legend-zero", component: "Legend", state: "displacement: range of zero" },
    { plot: "displacement", min: 0, max: 0 },
  ),
  // The plot options: deformation scale, legend range, below target, principal stress, isolate.
  legend(
    { id: "legend-true-scale", component: "Legend", state: "vonMises, deformed at true scale" },
    { ...STRESS, yieldValue: 276 },
    { deformation: { scale: 1, auto: false } },
  ),
  legend(
    {
      id: "legend-outline",
      component: "Legend",
      state: "vonMises, set scale ×200 with the undeformed outline",
    },
    { ...STRESS, yieldValue: 276 },
    { deformation: { scale: 200, auto: false }, view: { undeformed: true } },
  ),
  legend(
    { id: "legend-range-yield", component: "Legend", state: "vonMises, scale to yield" },
    { ...STRESS, max: 180, yieldValue: 276 },
    { view: { range: "limit" } },
  ),
  legend(
    {
      id: "legend-range-set",
      component: "Legend",
      state: "vonMises, max set below the peak: above it grey",
    },
    { ...STRESS, yieldValue: 276 },
    { view: { range: { max: 150 } } },
  ),
  legend(
    { id: "legend-fos-below", component: "Legend", state: "belowTarget, below target 2" },
    { plot: "belowTarget", min: 1.42, max: 40 },
    { view: { belowTarget: 0.031 } },
  ),
  legend(
    { id: "legend-principal-p1", component: "Legend", state: "principalMax, diverging on zero" },
    { plot: "principalMax", min: -84.2, max: 212.5, yieldValue: 276 },
  ),
  legend(
    {
      id: "legend-damage",
      component: "Legend",
      state: "damage, Miner's sum of the required cycles",
    },
    { plot: "damage", min: 0, max: 0.82, excludedPeak: 3.4 },
  ),
  legend(
    { id: "legend-principal-p3", component: "Legend", state: "principalMin, scale to ±yield" },
    { plot: "principalMin", min: -230.4, max: 31.7, yieldValue: 276 },
    { view: { range: "limit" } },
  ),
  legend(
    {
      id: "legend-isolate",
      component: "Legend",
      state: "vonMises, isolating the sharp corner",
    },
    { ...STRESS, max: 96.2, yieldValue: 276, excludedPeak: 152 },
    { view: { isolate: true } },
  ),
  legend(
    { id: "legend-options", component: "PlotOptions", state: "vonMises, plot options closed" },
    { ...STRESS, yieldValue: 276, excludedPeak: 412.6 },
    { options: "closed" },
  ),
  legend(
    {
      id: "legend-options-open",
      component: "PlotOptions",
      state: "safetyFactor, plot options open",
    },
    { plot: "safetyFactor", min: 1.42, max: 40, excludedPeak: 0.6 },
    { options: "open" },
  ),

  // Callouts.
  callouts({ id: "callout-max", component: "Callouts", state: "Max" }, [
    [callout("Max", "Max", `${stressFormat(274.1)} MPa`), AT_A],
  ]),
  callouts({ id: "callout-min", component: "Callouts", state: "Min, factor of safety" }, [
    [callout("Min", "Min", "1.44"), AT_A],
  ]),
  callouts({ id: "callout-singular", component: "Callouts", state: "Singular" }, [
    [callout("singular0", SINGULAR_LINE, "118 → 152 MPa when refined", "singular"), AT_A],
    [callout("singular1", SINGULAR_LINE, "96.2 → 117 MPa when refined", "singular"), AT_B],
  ]),
  callouts({ id: "callout-probe-trusted", component: "Callouts", state: "probe, trusted" }, [
    [callout("probe1", "Probe 1", `${formatNumber(84.27)} MPa`), AT_A],
  ]),
  callouts(
    {
      id: "callout-probe-untrusted",
      component: "Callouts",
      state: "probe, inside a singular region",
    },
    [[callout("probe2", "Probe 2", SINGULAR_LINE.toLowerCase(), "singular"), AT_A]],
  ),
  callouts(
    {
      id: "callout-family",
      component: "Callouts",
      state: "Max, probes and a singular spot together",
    },
    [
      [callout("Max", "Max", `${stressFormat(274.1)} MPa`), AT_A],
      [callout("probe1", "Probe 1", `${formatNumber(84.27)} MPa`), AT_B],
      [callout("singular0", SINGULAR_LINE, "", "singular"), AT_C],
    ],
  ),

  callouts({ id: "callout-note", component: "Callouts", state: "note pin, beside Max" }, [
    [callout("Max", "Max", `${stressFormat(274.1)} MPa`), AT_A],
    [callout("note-1", "Note 1", "Is the edge distance enough…", "note"), AT_B],
  ]),

  // Hover label.
  {
    id: "hover-label-face",
    area: "viewport-legend",
    component: "HoverLabel",
    state: "named face",
    width: 360,
    render: () => (
      <Seed
        setup={async () => {
          await mockStudy()
          const snap = useSession.getState().snapshot
          const face = snap ? geometryNames(snap)[0]?.faces[0] : undefined
          if (face) setUi({ hoverFace: face })
        }}
      >
        <Hovered />
      </Seed>
    ),
  },

  // View toolbar.
  toolbar(
    { id: "view-toolbar-setup", component: "ViewToolbar", state: "setup, before a run" },
    () => mockStudy().then(() => undefined),
  ),
  toolbar({ id: "view-toolbar-results", component: "ViewToolbar", state: "results" }, () => ran()),
  toolbar(
    {
      id: "view-toolbar-toggled",
      component: "ViewToolbar",
      state: "results, deformed, banded and turbo on",
    },
    async () => {
      await ran()
      setUi({ deformation: "deformed", banded: true, colormap: "turbo" })
    },
  ),
  toolbar(
    {
      id: "view-toolbar-views",
      component: "ViewToolbar",
      state: "views menu open (Space), with the navigation presets",
    },
    async () => {
      await ran()
      setUi({ viewsOpen: true })
    },
  ),
  toolbar({ id: "view-toolbar-probe", component: "ViewToolbar", state: "probing" }, async () => {
    await ran()
    setUi({ mode: { kind: "probing" } })
  }),

  // View cube (light and dark come from the two theme frames).
  {
    id: "view-cube",
    area: "viewport-legend",
    component: "ViewCube",
    state: "default",
    width: 160,
    render: () => <Cube />,
  },

  // The whole viewport: legend, Max callout, hatched singular corner, triad, cube.
  viewport({ id: "viewport-results", component: "Viewport", state: "results" }, () => ran()),
  // The mock bracket's weakest factor of safety is about 1.36.
  viewport(
    {
      id: "viewport-safety-factor-passes",
      component: "Viewport",
      state: "factor of safety, passes target 1",
    },
    async () => {
      await ran(1)
      setUi({ plot: "safetyFactor" })
    },
  ),
  viewport(
    {
      id: "viewport-safety-factor-fails",
      component: "Viewport",
      state: "factor of safety, fails target 2",
    },
    async () => {
      await ran(2)
      setUi({ plot: "safetyFactor" })
    },
  ),
  viewport(
    {
      id: "viewport-undeformed-outline",
      component: "Viewport",
      state: "deformed ×300 with the undeformed outline",
    },
    async () => {
      await ran()
      setUi({ deformScale: 300, undeformed: true })
    },
  ),
  viewport(
    { id: "viewport-fos-below", component: "Viewport", state: "factor of safety below target 6" },
    async () => {
      // The mock bracket's weakest factor of safety is about 5.15: a target of 6 fails in places.
      await ran(6)
      setUi({ plot: "safetyFactor", fos: "belowTarget" })
    },
  ),
  viewport(
    { id: "viewport-principal", component: "Viewport", state: "principal stress P1" },
    async () => {
      await ran()
      setUi({ plot: "principalMax" })
    },
  ),
  viewport(
    { id: "viewport-isolate", component: "Viewport", state: "isolating the sharp corner" },
    async () => {
      await ran()
      setUi({ isolate: true })
    },
  ),
  viewport(
    { id: "viewport-probes", component: "Viewport", state: "results with probes" },
    async () => {
      await ran()
      setUi({ mode: { kind: "probing" } })
    },
  ),
  viewport(
    { id: "viewport-section", component: "Viewport", state: "section, run without a volume" },
    async () => {
      await ran()
      setUi({ clip: { normal: "+X" } })
    },
  ),
  viewport(
    { id: "viewport-mesh-quality", component: "Viewport", state: "mesh quality, before a run" },
    async () => {
      const client = await mockStudy()
      await client.execute({ cmd: "mesh.generate" }, { kind: "human", name: "Maya" })
      await refreshSession()
      // The mesh blobs load after the snapshot; wait for the scene the viewport draws.
      for (let i = 0; i < 100 && useSession.getState().mesh === null; i++) await sleep(30)
      setUi({ meshQuality: true, meshView: true })
    },
  ),
  viewport(
    { id: "viewport-mesh-stale", component: "Viewport", state: "mesh, setup changed since" },
    async () => {
      const client = await mockStudy()
      await client.execute({ cmd: "mesh.generate" }, { kind: "human", name: "Maya" })
      await client.execute({ cmd: "mesh.set", size: "fine" }, { kind: "human", name: "Maya" })
      await refreshSession()
      for (let i = 0; i < 100 && useSession.getState().mesh === null; i++) await sleep(30)
      setUi({ meshView: true, plot: null })
    },
  ),
  viewport({ id: "viewport-setup", component: "Viewport", state: "setup, before a run" }, () =>
    mockStudy().then(() => undefined),
  ),
  viewport(
    { id: "viewport-proposal", component: "Viewport", state: "an agent's proposal as ghosts" },
    async () => {
      const client = await mockStudy({
        commands: [
          { cmd: "geometry.import", path: "l-bracket.step" },
          { cmd: "material.assign", material: "al-6061-t6" },
        ],
      })
      await client.execute(
        {
          cmd: "study.apply",
          commands: [
            { cmd: "support.add", kind: "fixed", target: "hole1" },
            { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
          ],
          propose: true,
        },
        { kind: "agent", name: "Claude" },
      )
      await refreshSession()
    },
  ),
  ...FREE_MOTION.map(({ id, state, supports }) =>
    viewport({ id, component: "Viewport", state }, async () => {
      await mockStudy({
        commands: [
          { cmd: "geometry.import", path: "l-bracket.step" },
          { cmd: "material.assign", material: "al-6061-t6" },
          ...supports,
          { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
        ],
      })
      // What hovering the setup guide's under-held row shows.
      const under = useSession
        .getState()
        .snapshot?.problems.find((p) => p.code === "UnderConstrained")
      setUi({ motions: under?.motions ?? null })
    }),
  ),
  // The open panel's draft, drawn in the selection colour before OK (lib/draft-preview).
  viewport(
    { id: "viewport-draft-fixture", component: "Viewport", state: "draft: a new fixture" },
    () =>
      drafting(
        { kind: "fixture", target: { new: "pinned" } },
        { cmd: "support.add", kind: "pinned", target: "hole2" },
        "hole2",
      ),
  ),
  viewport(
    { id: "viewport-draft-force", component: "Viewport", state: "draft: a new force along +X" },
    () =>
      drafting(
        { kind: "load", target: { new: "force" } },
        { cmd: "load.add", kind: "force", target: "hole2", value: "800 N", direction: "+X" },
        "hole2",
      ),
  ),
  viewport(
    {
      id: "viewport-draft-pressure-pull",
      component: "Viewport",
      state: "draft: a pressure pulling out",
    },
    () =>
      drafting(
        { kind: "load", target: { new: "pressure" } },
        { cmd: "load.add", kind: "pressure", target: "face.top", value: "-2 MPa" },
        "face.top",
      ),
  ),
  viewport(
    {
      id: "viewport-draft-edit-load",
      component: "Viewport",
      state: "draft: editing Force-1, its committed arrows hidden",
    },
    () =>
      drafting(
        { kind: "load", target: { edit: "load-1" } },
        { cmd: "item.update", id: "load-1", patch: { value: "750 N", direction: "+Y" } },
        "hole3",
      ),
  ),
  viewport(
    {
      id: "viewport-draft-refine",
      component: "Viewport",
      state: "draft: a mesh control on a hole",
    },
    () =>
      drafting(
        { kind: "refine", target: { new: "refine" } },
        { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" },
        "hole1",
      ),
  ),
  viewport(
    {
      id: "viewport-refine",
      component: "Viewport",
      state: "mesh controls: refined faces and a refined ball",
    },
    () =>
      mockStudy({
        commands: [
          ...BRACKET_SETUP,
          { cmd: "mesh.refine", target: "hole2", size: "0.5 mm" },
          { cmd: "mesh.refine", around: { center: [0, 0, 0], radius: "8 mm" }, size: "0.5 mm" },
        ],
      }).then(() => undefined),
  ),
  viewport(
    {
      id: "viewport-thermal-loads",
      component: "Viewport",
      state: "thermal study: heat power in, convection out, a held temperature",
    },
    () =>
      mockStudy({
        commands: [
          ...BRACKET_SETUP,
          { cmd: "study.set", analysis: { type: "thermal" } },
          { cmd: "thermal.add", kind: "heatPower", target: "hole2", value: "15 W" },
          {
            cmd: "thermal.add",
            kind: "convection",
            target: "face.top",
            ambient: "20 °C",
            coefficient: "10 W/(m^2*K)",
          },
          { cmd: "thermal.add", kind: "temperature", target: "face.bottom", value: "40 °C" },
        ],
      }).then(() => undefined),
  ),
  viewport(
    {
      id: "viewport-draft-refine-ball",
      component: "Viewport",
      state: "draft: editing a ball mesh control",
    },
    async () => {
      await mockStudy({
        commands: [
          ...BRACKET_SETUP,
          { cmd: "mesh.refine", around: { center: [0, 0, 0], radius: "8 mm" }, size: "0.5 mm" },
        ],
      })
      openDraft(
        { kind: "refine", target: { edit: "refine-1" } },
        {
          cmd: "item.update",
          id: "refine-1",
          patch: { around: { center: [0, 0, 0], radius: "12 mm" } },
        },
        [],
      )
    },
  ),
  viewport(
    { id: "viewport-agent", component: "Viewport", state: "agent cursor at work" },
    async () => {
      await mockStudy()
      const snap = useSession.getState().snapshot
      const faces = snap ? (geometryNames(snap)[0]?.faces ?? []) : []
      useSession.setState({
        agentFocus: {
          author: { kind: "agent", name: "Claude" },
          faces,
          cmd: "support.add",
          seq: 1,
        },
        agentWorking: true,
      })
    },
  ),
  // Compare with previous run: the load doubled between the two runs (same mesh).
  compare({ id: "compare-side-by-side", component: "CompareView", state: "side by side" }, () =>
    ranTwice("side-by-side"),
  ),
  compare({ id: "compare-difference", component: "CompareView", state: "difference" }, () =>
    ranTwice("difference"),
  ),
  compare(
    {
      id: "compare-difference-unavailable",
      component: "CompareView",
      state: "difference unavailable: different meshes",
    },
    () => ranTwice("difference", DIFFERENT_MESHES),
  ),
  compare(
    { id: "compare-no-previous", component: "CompareView", state: "no previous run" },
    async () => {
      await ran()
      setUi({ compare: "side-by-side" })
    },
    { draws: false },
  ),
]
