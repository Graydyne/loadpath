import { Grid, OrbitControls } from "@react-three/drei"
import { Canvas } from "@react-three/fiber"
import { useMemo, useRef, type ReactNode } from "react"
import { MOUSE } from "three"
import { staticResultsOf } from "@loadpath/contracts"
import { autoDeformationScale } from "@loadpath/viewport"
import { type RightPanel, VIEW_CUBE_MARGIN } from "../../lib/panels"
import { plotField } from "../../lib/plot"
import { agentPhrase } from "../../lib/agent-phrase"
import { loadsOf, partPlaces, supportsOf } from "../../lib/study-view"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { AgentCursorMark } from "./AgentCursor"
import { CameraRig } from "./CameraRig"
import { Edges } from "./Edges"
import { FrameDemand } from "./FrameDemand"
import { Glyphs } from "./Glyphs"
import { HoverLabel, type HoverLabelRef } from "./HoverLabel"
import { Legend } from "./Legend"
import { PartMesh } from "./PartMesh"
import { CalloutLayer, CalloutProjector } from "./Callouts"
import { plotCallouts, singularCallouts } from "../../lib/probe"
import {
  bounds,
  facesCentroid,
  floorBelow,
  MODEL_ROTATION,
  trianglesByFace,
  type DrawnSurface,
} from "./scene-data"
import { viewportColors } from "./theme-colors"
import { Triad, TriadDriver } from "./Triad"
import { viewportPhase } from "../../lib/viewport-phase"
import { Spinner } from "@/components/ui/spinner"
import { ViewCube } from "./ViewCube"
import { ViewToolbar } from "./ViewToolbar"

/**
 * The 3D view: part, edges, fixture and load glyphs, result contours, probes and the agent cursor.
 * `sidebar` (the study tree) heads the left overlay column, above the legend. The view cube stays
 * put, clear of where the right dock opens, so opening or closing a panel never moves it.
 */
export function Viewport({
  sidebar = null,
  right = null,
}: {
  sidebar?: ReactNode
  /** Which dock covers the right edge; the view cube keeps clear of it whether open or not. */
  right?: RightPanel
}) {
  const snap = useSession((s) => s.snapshot)
  const geometry = useSession((s) => s.geometry)
  const resultScene = useSession((s) => s.results)
  const geometryLoad = useSession((s) => s.geometryLoad)
  const phase = viewportPhase(snap, geometry, geometryLoad)
  // Nothing is drawn over the view before the part it sits on (lib/viewport-phase).
  const tess = phase === "ready" ? (geometry?.surface ?? null) : null
  const agentFocus = useSession((s) => s.agentFocus)
  const agentWorking = useSession((s) => s.agentWorking)
  const theme = useUi((s) => s.theme)
  const plot = useUi((s) => s.plot)
  const colormap = useUi((s) => s.colormap)
  const banded = useUi((s) => s.banded)
  const deformation = useUi((s) => s.deformation)
  const deformed = deformation !== "undeformed"
  const trueScale = useUi((s) => s.trueScale)
  const meshView = useUi((s) => s.meshView)
  const edges = useUi((s) => s.edges)
  const probes = useUi((s) => s.probes)
  const probing = useUi((s) => s.mode.kind === "probing")
  const editing = useUi((s) => s.mode.kind === "editing")
  const setSelection = useUi((s) => s.setSelection)

  const colors = useMemo(() => viewportColors(theme), [theme])
  const triad = useRef<SVGSVGElement>(null)
  const hoverLabel = useRef<HoverLabelRef>({ el: null })

  const results = snap?.results ?? null
  // The result scene must belong to the snapshot's results (a new run's blobs may still load).
  const result =
    resultScene !== null && results?.skin?.positions === resultScene.key ? resultScene : null
  const showResult = !!(plot && results && result && !editing)
  const surface: DrawnSurface | null = showResult && result ? result.surface : tess
  const stat = results ? staticResultsOf(results.summary) : null
  const maxDisp = stat?.peaks.displacement.value ?? 0
  const geo = useMemo(() => (tess ? bounds(tess.positions) : null), [tess])
  const scale = trueScale ? 1 : autoDeformationScale(maxDisp, geo?.diagonal ?? 1)
  const field = useMemo(
    () =>
      showResult && plot && result && results
        ? plotField(plot, result, results.summary, deformed ? { scale, trueScale } : null)
        : null,
    [showResult, plot, result, results, deformed, scale, trueScale],
  )
  const supports = useMemo(() => (snap ? supportsOf(snap) : []), [snap])
  const loads = useMemo(() => (snap ? loadsOf(snap) : []), [snap])
  const byFace = useMemo(() => (surface ? trianglesByFace(surface) : null), [surface])
  const tessByFace = useMemo(() => (tess ? trianglesByFace(tess) : null), [tess])

  const deform = showResult && deformed ? scale : 0
  const looping = showResult && deformation === "animating"
  // The grid lies under the shape as drawn: a deformed result sags below the undeformed part.
  const floor = useMemo(
    () =>
      surface && geo
        ? floorBelow(
            surface.positions,
            showResult && result ? result.displacement : null,
            deform,
            geo.diagonal,
          )
        : 0,
    [surface, geo, showResult, result, deform],
  )

  // A point the agent looked at (the weakest spot) is where the cursor lands; else its faces.
  const agentAt =
    agentFocus?.at ??
    (agentFocus && tess && tessByFace && agentFocus.faces.length > 0
      ? facesCentroid(tess, tessByFace, agentFocus.faces)
      : null)

  const callouts = useMemo(() => {
    if (!field || !result || !results) return []
    const mesh = {
      key: result.key,
      positions: result.surface.positions,
      displacement: result.displacement,
    }
    return [
      ...plotCallouts(field, probes, mesh),
      ...(field.model.excluded !== null
        ? singularCallouts(staticResultsOf(results.summary)?.singularities ?? [], mesh)
        : []),
    ]
  }, [field, probes, result, results])
  const calloutEls = useRef(new Map<string, HTMLDivElement>())
  const agentMark = useRef<HTMLDivElement>(null)

  return (
    <div
      className={`viewport-bg absolute inset-0 select-none [container-type:size] ${probing ? "cursor-crosshair" : ""}`}
      onPointerMove={(e) => {
        const el = hoverLabel.current.el
        if (!el) return
        const r = e.currentTarget.getBoundingClientRect()
        el.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 16}px)`
      }}
    >
      {surface && geo && tess && byFace && tessByFace ? (
        <Canvas
          frameloop="demand"
          orthographic
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          camera={{ position: [120, 100, 120], zoom: 4, near: -5000, far: 5000 }}
          onPointerMissed={(e) => {
            if (e.button !== 0) return
            const ui = useUi.getState()
            if (ui.mode.kind === "idle" && ui.selection.length > 0) setSelection([])
          }}
          aria-label="3D view of the part"
        >
          <ambientLight intensity={0.55} />
          <directionalLight position={[-60, 120, 80]} intensity={1.6} />
          <directionalLight position={[80, -20, 40]} intensity={0.4} />
          <group rotation={MODEL_ROTATION}>
            <PartMesh
              surface={surface}
              field={field}
              displacement={showResult && result ? result.displacement : null}
              resultKey={showResult && result ? result.key : null}
              palette={colors.part}
              colormap={colormap}
              banded={banded}
              meshView={meshView && showResult}
              stale={showResult && (results?.stale ?? false)}
              deform={deform}
              animate={looping}
            />
            {edges && geometry ? (
              <Edges
                outlines={geometry.outlines}
                result={showResult ? result : null}
                color={colors.edge}
                deform={deform}
                animate={looping}
              />
            ) : null}
            {/* Fixtures and loads mark the setup; over a (deformed) result they would float. */}
            {snap && !showResult ? (
              <Glyphs
                surface={tess}
                byFace={tessByFace}
                supports={supports}
                loads={loads}
                diagonal={geo.diagonal}
                centroid={geo.center}
                colors={{ fixture: colors.fixture, load: colors.load }}
              />
            ) : null}
            <CalloutProjector
              callouts={callouts}
              registry={calloutEls}
              deform={deform}
              animate={looping}
              part={surface}
              right={right}
              agent={
                agentFocus && agentAt
                  ? { focus: agentFocus, at: agentAt, mark: agentMark, visible: agentWorking }
                  : null
              }
            />
          </group>
          <Grid
            position={[geo.center[0], floor, -geo.center[1]]}
            args={[10, 10]}
            cellSize={5}
            sectionSize={25}
            cellColor={colors.grid}
            sectionColor={colors.gridMajor}
            cellThickness={0.6}
            sectionThickness={1}
            fadeDistance={geo.diagonal * 4}
            fadeStrength={1.5}
            infiniteGrid
            followCamera={false}
          />
          <OrbitControls
            makeDefault
            enableDamping={false}
            zoomToCursor
            mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.PAN }}
          />
          <CameraRig center={geo.center} radius={geo.radius} part={surface} />
          <TriadDriver svg={triad} />
          <FrameDemand active={looping || agentWorking} />
          <ViewCube colors={colors.cube} margin={VIEW_CUBE_MARGIN} />
        </Canvas>
      ) : null}
      {surface && geo ? <CalloutLayer callouts={callouts} registry={calloutEls} /> : null}
      {phase === "loading" || phase === "error" ? (
        // The part is on its way: say so where it will appear, instead of an empty view.
        <div
          role="status"
          className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-dim"
        >
          {phase === "loading" ? (
            <>
              <Spinner label="Loading the part" /> Loading the part.
            </>
          ) : (
            <>
              Could not draw the part: {geometryLoad.state === "failed" ? geometryLoad.error : null}
            </>
          )}
        </div>
      ) : null}
      {surface && geo && agentFocus && agentAt ? (
        <AgentCursorMark
          ref={agentMark}
          focus={agentFocus}
          doing={agentPhrase(agentFocus.cmd, agentFocus.faces, partPlaces(snap), agentFocus.place)}
          visible={agentWorking}
        />
      ) : null}

      {surface ? (
        <>
          {/* One column above the triad (64px + margin): the tree, then the legend. */}
          {/* data-overlay-panels: the callout layout keeps labels off each of its panels. */}
          <div
            data-overlay-panels
            className="pointer-events-none absolute top-3 bottom-[84px] left-3 z-10 flex flex-col items-start gap-2 *:pointer-events-auto"
          >
            {sidebar}
            {field && results && plot ? (
              <Legend
                model={field.model}
                colormap={colormap}
                banded={banded}
                stale={results.stale}
              />
            ) : null}
          </div>
          <Triad svg={triad} colors={colors.axes} />
          <ViewToolbar />
          <HoverLabel labelRef={hoverLabel} />
          {probing && showResult ? (
            <p className="float pointer-events-none absolute bottom-16 left-1/2 z-10 -translate-x-1/2 rounded-md px-2 py-1 text-xs">
              Click the part to probe. Esc to stop.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
