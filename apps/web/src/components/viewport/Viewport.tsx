import { Grid, OrbitControls } from "@react-three/drei"
import { Canvas } from "@react-three/fiber"
import { useMemo, useRef, type ReactNode } from "react"
import { MOUSE } from "three"
import { autoDeformationScale } from "@loadpath/viewport"
import { DOCK_INSET, RIGHT_PANEL_WIDTH, type RightPanel } from "../../lib/panels"
import { plotField } from "../../lib/plot"
import { agentPhrase } from "../../lib/agent-phrase"
import { geometryNames, loadsOf, supportsOf } from "../../lib/study-view"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { AgentCursor, AgentCursorMark } from "./AgentCursor"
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
  MODEL_ROTATION,
  trianglesByFace,
  type DrawnSurface,
} from "./scene-data"
import { viewportColors } from "./theme-colors"
import { Triad, TriadDriver } from "./Triad"
import { ViewCube } from "./ViewCube"
import { ViewToolbar } from "./ViewToolbar"

/**
 * The 3D view: part, edges, fixture and load glyphs, result contours, probes and the agent cursor.
 * `sidebar` (the study tree) heads the left overlay column, above the legend; `right` says which
 * dock covers the right edge, so the view cube moves clear of it.
 */
export function Viewport({
  sidebar = null,
  right = null,
}: {
  sidebar?: ReactNode
  right?: RightPanel
}) {
  const snap = useSession((s) => s.snapshot)
  const geometry = useSession((s) => s.geometry)
  const resultScene = useSession((s) => s.results)
  const tess = geometry?.surface ?? null
  const agentFocus = useSession((s) => s.agentFocus)
  const agentWorking = useSession((s) => s.agentWorking)
  const theme = useUi((s) => s.theme)
  const plot = useUi((s) => s.plot)
  const colormap = useUi((s) => s.colormap)
  const banded = useUi((s) => s.banded)
  const deformed = useUi((s) => s.deformed)
  const animate = useUi((s) => s.animate)
  const trueScale = useUi((s) => s.trueScale)
  const meshView = useUi((s) => s.meshView)
  const edges = useUi((s) => s.edges)
  const probes = useUi((s) => s.probes)
  const probeMode = useUi((s) => s.probeMode)
  const editor = useUi((s) => s.editor)
  const setUi = useUi((s) => s.set)

  const colors = useMemo(() => viewportColors(theme), [theme])
  const triad = useRef<SVGSVGElement>(null)
  const hoverLabel = useRef<HoverLabelRef>({ el: null })

  const results = snap?.results ?? null
  // The result scene must belong to the snapshot's results (a new run's blobs may still load).
  const result =
    resultScene !== null && results?.skin?.positions === resultScene.key ? resultScene : null
  const showResult = !!(plot && results && result && !editor)
  const surface: DrawnSurface | null = showResult && result ? result.surface : tess
  const yieldStress = snap?.material?.yield ?? null
  const maxDisp = results?.summary.peaks.displacement.value ?? 0
  const geo = useMemo(() => (tess ? bounds(tess.positions) : null), [tess])
  const scale = trueScale ? 1 : autoDeformationScale(maxDisp, geo?.diagonal ?? 1)
  const field = useMemo(
    () =>
      showResult && plot && result && results
        ? plotField(
            plot,
            result,
            results.summary,
            yieldStress,
            deformed ? { scale, trueScale } : null,
          )
        : null,
    [showResult, plot, result, results, yieldStress, deformed, scale, trueScale],
  )
  const supports = useMemo(() => (snap ? supportsOf(snap) : []), [snap])
  const loads = useMemo(() => (snap ? loadsOf(snap) : []), [snap])
  const byFace = useMemo(() => (surface ? trianglesByFace(surface) : null), [surface])
  const tessByFace = useMemo(() => (tess ? trianglesByFace(tess) : null), [tess])

  const deform = showResult && deformed ? scale : 0
  const looping = showResult && animate

  const agentAt =
    agentFocus && tess && tessByFace && agentFocus.faces.length > 0
      ? facesCentroid(tess, tessByFace, agentFocus.faces)
      : null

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
        ? singularCallouts(results.summary.singularities, mesh)
        : []),
    ]
  }, [field, probes, result, results])
  const calloutEls = useRef(new Map<string, HTMLDivElement>())
  const agentMark = useRef<HTMLDivElement>(null)

  return (
    <div
      className={`viewport-bg absolute inset-0 select-none [container-type:size] ${probeMode ? "cursor-crosshair" : ""}`}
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
            if (!ui.editor && !ui.probeMode && ui.selection.length > 0) setUi({ selection: [] })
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
            {snap ? (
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
            />
            {agentFocus && agentAt ? (
              <AgentCursor focus={agentFocus} at={agentAt} mark={agentMark} />
            ) : null}
          </group>
          <Grid
            position={[geo.center[0], geo.min[2] - 0.05, -geo.center[1]]}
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
          <CameraRig center={geo.center} radius={geo.radius} />
          <TriadDriver svg={triad} />
          <FrameDemand active={looping || agentWorking} />
          <ViewCube
            colors={colors.cube}
            // Clear of the right dock, and below the command bar when the dock pushes it this way.
            margin={right !== null ? [64 + RIGHT_PANEL_WIDTH + DOCK_INSET, 112] : [64, 64]}
          />
        </Canvas>
      ) : null}
      {surface && geo ? <CalloutLayer callouts={callouts} registry={calloutEls} /> : null}
      {agentFocus && agentAt ? (
        <AgentCursorMark
          ref={agentMark}
          focus={agentFocus}
          doing={agentPhrase(agentFocus.cmd, agentFocus.faces, snap ? geometryNames(snap) : [])}
          visible={agentWorking}
        />
      ) : null}

      {surface ? (
        <>
          {/* One column above the triad (64px + margin): the tree, then the legend. */}
          <div className="pointer-events-none absolute top-3 bottom-[84px] left-3 z-10 flex flex-col items-start gap-2 *:pointer-events-auto">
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
          {probeMode && showResult ? (
            <p className="float pointer-events-none absolute bottom-16 left-1/2 z-10 -translate-x-1/2 rounded-md px-2 py-1 text-xs">
              Click the part to probe. Esc to stop.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
