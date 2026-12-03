import { _roots, Canvas } from "@react-three/fiber"
import { useRef, type ReactNode } from "react"
import {
  legendFormat,
  legendRange,
  plotModel,
  type ColormapName,
  type PlotModel,
} from "@loadpath/viewport"
import { CalloutLabel, type CalloutSide } from "@/components/viewport/Callouts"
import { HoverLabel, type HoverLabelRef } from "@/components/viewport/HoverLabel"
import { Legend } from "@/components/viewport/Legend"
import { viewportColors } from "@/components/viewport/theme-colors"
import { ViewCube } from "@/components/viewport/ViewCube"
import { Viewport } from "@/components/viewport/Viewport"
import { ViewToolbar } from "@/components/viewport/ViewToolbar"
import { formatGrowth, formatNumber } from "../../lib/format"
import type { Plot } from "../../lib/plot"
import type { Callout } from "../../lib/probe"
import { geometryNames } from "../../lib/study-view"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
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
function field(s: FieldSpec, deformation: number): PlotModel {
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
    deformation: { scale: deformation, trueScale: false },
  }
  return s.plot === "displacement"
    ? plotModel({ ...common, field: s.plot, trusted: null })
    : plotModel({
        ...common,
        field: s.plot,
        trusted: Uint8Array.from(values, (_, i) => (i < 2 ? 1 : 0)),
        singularities: [],
      })
}

const legend = (
  head: Head<"Legend">,
  spec: FieldSpec,
  opts: { banded?: boolean; stale?: boolean; colormap?: ColormapName; deformation?: number } = {},
): GalleryEntry => ({
  ...head,
  area: "viewport-legend",
  width: 220,
  render: () => (
    <div className="viewport-bg relative flex h-[340px] flex-col p-3">
      <Legend
        model={field(spec, opts.deformation ?? 47.6)}
        colormap={opts.colormap ?? "rainbow"}
        banded={opts.banded ?? false}
        stale={opts.stale ?? false}
      />
    </div>
  ),
})

const STRESS = { plot: "vonMises", min: 6.1, max: 274.1 } as const

/** A callout drawn where the projector would put it, on the viewport background. */
function Pinned({ callouts }: { callouts: readonly (readonly [Callout, CalloutSide])[] }) {
  return (
    <div className="viewport-bg relative h-[150px] overflow-hidden">
      {callouts.map(([c, side], i) => (
        <CalloutLabel
          key={c.key}
          callout={c}
          side={side}
          style={{
            transform: `translate(${side.x === "e" ? 24 + i * 8 : 300 - i * 8}px, ${side.y === "n" ? 110 - i * 50 : 30 + i * 50}px)`,
          }}
        />
      ))}
    </div>
  )
}

const callout = (key: string, label: string, text: string, tone: Callout["tone"] = "normal") =>
  ({ key, label, text, at: [0, 0, 0], shift: [0, 0, 0], tone }) as const satisfies Callout

const stressFormat = legendFormat(legendRange(STRESS.min, STRESS.max))
const NE: CalloutSide = { x: "e", y: "n" }
const SW: CalloutSide = { x: "w", y: "s" }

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

const setUi = (patch: Parameters<ReturnType<typeof useUi.getState>["set"]>[0]) =>
  useUi.getState().set(patch)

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
        <Viewport />
        <Settle ms={300} />
      </div>
    </Seed>
  ),
})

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

export const entries: GalleryEntry[] = [
  // Legend, one per plot.
  legend(
    { id: "legend-von-mises", component: "Legend", state: "vonMises" },
    { ...STRESS, yieldValue: 200 },
  ),
  legend(
    { id: "legend-displacement", component: "Legend", state: "displacement" },
    { plot: "displacement", min: 0, max: 0.4127 },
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

  // Callouts.
  callouts({ id: "callout-max", component: "Callouts", state: "Max" }, [
    [callout("Max", "Max", `${stressFormat(274.1)} MPa`), NE],
  ]),
  callouts({ id: "callout-min", component: "Callouts", state: "Min, factor of safety" }, [
    [callout("Min", "Min", "1.44"), NE],
  ]),
  callouts({ id: "callout-singular", component: "Callouts", state: "Singular" }, [
    [callout("singular0", "Singular 1", formatGrowth(32), "singular"), NE],
    [callout("singular1", "Singular 2", formatGrowth(18), "singular"), SW],
  ]),
  callouts({ id: "callout-probe-trusted", component: "Callouts", state: "probe, trusted" }, [
    [callout("probe1", "Probe 1", `${formatNumber(84.27)} MPa`), NE],
  ]),
  callouts(
    {
      id: "callout-probe-untrusted",
      component: "Callouts",
      state: "probe, inside a singular region",
    },
    [[callout("probe2", "Probe 2", `${formatNumber(118.8)} MPa, singular`, "singular"), NE]],
  ),
  callouts(
    {
      id: "callout-family",
      component: "Callouts",
      state: "Max, probes and a singular spot together",
    },
    [
      [callout("Max", "Max", `${stressFormat(274.1)} MPa`), NE],
      [callout("probe1", "Probe 1", `${formatNumber(84.27)} MPa`), SW],
      [callout("singular0", "Singular 1", formatGrowth(32), "singular"), SW],
    ],
  ),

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
      setUi({ deformed: true, banded: true, colormap: "turbo" })
    },
  ),
  toolbar({ id: "view-toolbar-probe", component: "ViewToolbar", state: "probing" }, async () => {
    await ran()
    setUi({ probeMode: true })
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
    { id: "viewport-probes", component: "Viewport", state: "results with probes" },
    async () => {
      await ran()
      setUi({ probeMode: true })
    },
  ),
  viewport({ id: "viewport-setup", component: "Viewport", state: "setup, before a run" }, () =>
    mockStudy().then(() => undefined),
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
]
