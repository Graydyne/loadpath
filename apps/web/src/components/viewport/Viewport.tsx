import { OrbitControls } from "@react-three/drei"
import { Canvas } from "@react-three/fiber"
import { useCallback, useMemo, useRef, type ReactNode } from "react"
import { staticResultsOf } from "@loadpath/contracts"
import { clipPlane, deformationOf, floorBelow, plotColormap, removedBy } from "@loadpath/viewport"
import {
  isCompact,
  type OverlayLayout,
  overlayRects,
  type RightPanel,
  viewCubeMargin,
} from "../../lib/panels"
import { viewRoom } from "../../lib/view-room"
import { coveredRects } from "../../lib/panel-rects"
import { OverlayColumn } from "./OverlayColumn"
import { drawnPlot, meshQualityField, plotField } from "../../lib/plot"
import { agentPhrase } from "../../lib/agent-phrase"
import { pendingProposal } from "../../lib/proposal"
import { loadsOf, partPlaces, refinementsOf, supportsOf, thermalsOf } from "../../lib/study-view"
import { draftScene, withoutHidden } from "../../lib/draft-preview"
import { displacementOf } from "../../state/scene-loader"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { AgentCursorMark } from "./AgentCursor"
import { CameraRig } from "./CameraRig"
import { Edges } from "./Edges"
import { BodyOutline } from "./BodyOutline"
import { UndeformedOutline } from "./UndeformedOutline"
import { PlotOptions } from "./PlotOptions"
import { FrameDemand } from "./FrameDemand"
import { FreeMotionGhost } from "./FreeMotionGhost"
import { type GlyphLook, Glyphs } from "./Glyphs"
import { RefineGlyphs } from "./RefineGlyphs"
import { ThermalGlyphs } from "./ThermalGlyphs"
import { GroundGrid } from "./GroundGrid"
import { HoverLabel, type HoverLabelRef } from "./HoverLabel"
import { Legend } from "./Legend"
import { PartMesh } from "./PartMesh"
import { LookTracker } from "./LookTracker"
import { sectionCallouts } from "../../lib/section-probe"
import { SectionCap, useVolume } from "./SectionCap"
import { SectionPanel } from "./SectionPanel"
import { CalloutLayer, CalloutProjector } from "./Callouts"
import { noteCallouts } from "../../lib/notes"
import { plotCallouts, singularCallouts, vertexShift } from "../../lib/probe"
import {
  bounds,
  facesCentroid,
  MODEL_ROTATION,
  trianglesByFace,
  type DrawnSurface,
} from "./scene-data"
import { viewportColors } from "./theme-colors"
import { Triad, TriadDriver } from "./Triad"
import { viewportPhase } from "../../lib/viewport-phase"
import { Spinner } from "@/components/ui/spinner"
import { ViewCube } from "./ViewCube"
import { ViewNavigation } from "./ViewNavigation"
import { ViewToolbar } from "./ViewToolbar"
import { HintLine } from "./HintLine"
import { UP_TURN, upComponent, upOf } from "../../lib/up-frame"
import { FacePicker, FaceXray, type PickerApi } from "./FacePicker"
import { SelectionLine } from "./SelectionLine"
import { ViewportMenus } from "./ViewportMenus"
import { resultHidden } from "../../lib/result-shown"

/**
 * The 3D view: part, edges, fixture and load glyphs, result contours, probes and the agent cursor.
 * `sidebar` (the study tree, and the right dock when stacked) heads the left overlay column, above
 * the legend. The view cube stays put, clear of where the right dock opens, so opening or closing
 * a panel never moves it.
 */
export function Viewport({
  layout,
  sidebar = null,
  right = null,
}: {
  /** How the docks share this canvas (lib/panels `overlayLayout` of its width). */
  layout: OverlayLayout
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
  const stress = useUi((s) => s.stress)
  const setStress = useUi((s) => s.setStress)
  const colormap = useUi((s) => s.colormap)
  const banded = useUi((s) => s.banded)
  const deformation = useUi((s) => s.deformation)
  const deformed = deformation !== "undeformed"
  const deformScale = useUi((s) => s.deformScale)
  const undeformed = useUi((s) => s.undeformed)
  const ranges = useUi((s) => s.ranges)
  const fos = useUi((s) => s.fos)
  const isolate = useUi((s) => s.isolate)
  const meshView = useUi((s) => s.meshView)
  const edges = useUi((s) => s.edges)
  const probes = useUi((s) => s.probes)
  const sectionProbes = useUi((s) => s.sectionProbes)
  const probing = useUi((s) => s.mode.kind === "probing")
  const editing = useUi((s) => s.mode.kind === "editing")
  const setSelection = useUi((s) => s.setSelection)
  const clip = useUi((s) => s.clip)

  const colors = useMemo(() => viewportColors(theme), [theme])
  const triad = useRef<SVGSVGElement>(null)
  const hoverLabel = useRef<HoverLabelRef>({ el: null })
  // The right-click menu and Select Other ask the scene what is under the pointer through these.
  const root = useRef<HTMLDivElement>(null)
  const picker = useRef<PickerApi | null>(null)

  const results = snap?.results ?? null
  // The result scene must belong to the snapshot's results (a new run's blobs may still load).
  const result =
    resultScene !== null && results?.skin?.positions === resultScene.key ? resultScene : null
  // An agent's proposal is drawn on the setup, so a waiting one shows the part, not a result.
  const proposal = pendingProposal(snap)
  // The mesh mesh.generate made: its quality plot in place of any result, or its
  // element edges before there is a result to draw them on.
  const meshScene = useSession((s) => s.mesh)
  const meshQuality = useUi((s) => s.meshQuality)
  const generated = snap?.mesh.generated ?? null
  const meshReady =
    meshScene !== null &&
    generated?.skin.positions === meshScene.key &&
    !editing &&
    proposal === null
  const showResult =
    !editing &&
    result !== null &&
    resultHidden({
      results: results !== null,
      plot,
      proposal: proposal !== null,
      meshQuality: meshReady && meshQuality,
    }) === null
  const meshShown = meshReady && (meshQuality || (meshView && !showResult)) ? meshScene : null
  const surface: DrawnSurface | null = meshShown
    ? meshShown.surface
    : showResult && result
      ? result.surface
      : tess
  const stat = results ? staticResultsOf(results.summary) : null
  const maxDisp = stat?.peaks.displacement.value ?? 0
  const geo = useMemo(() => (tess ? bounds(tess.positions) : null), [tess])
  const scale = deformationOf(deformScale, maxDisp, geo?.diagonal ?? 1).scale
  const range = plot === null ? "auto" : (ranges[plot] ?? "auto")
  const meshField = useMemo(
    () => (meshShown !== null && meshQuality ? meshQualityField(meshShown) : null),
    [meshShown, meshQuality],
  )
  const resultField = useMemo(
    () =>
      showResult && plot && result && results
        ? plotField(drawnPlot(plot, stress, fos), result, results.summary, {
            deformation: deformed ? { scale, auto: deformScale === "auto" } : null,
            undeformed,
            range,
            isolate,
          })
        : null,
    [
      showResult,
      plot,
      stress,
      fos,
      result,
      results,
      deformed,
      scale,
      deformScale,
      undeformed,
      range,
      isolate,
    ],
  )
  const field = meshField ?? resultField
  // The below-target and principal plots draw with their own colours, whatever map is chosen.
  const drawnMap = field ? plotColormap(field.model, colormap) : colormap
  // A section cuts a shown result open; its cut face is filled from the solved volume.
  const volumeRef = results?.volume ?? null
  const volume = useVolume(volumeRef, showResult && clip !== null)
  const plane = useMemo(
    () => (showResult && result && clip ? clipPlane(clip, result.surface.positions) : null),
    [showResult, result, clip],
  )
  // The open panel's draft is drawn in place of the item it edits, until OK (lib/draft-preview).
  const draftCommand = useUi((s) => (s.mode.kind === "editing" ? s.mode.draft : undefined))
  const draft = useMemo(() => draftScene(snap, draftCommand), [snap, draftCommand])
  const hidden = draft?.hidden ?? null
  const supports = useMemo(
    () => withoutHidden(snap ? supportsOf(snap) : [], hidden),
    [snap, hidden],
  )
  const loads = useMemo(() => withoutHidden(snap ? loadsOf(snap) : [], hidden), [snap, hidden])
  const thermals = useMemo(
    () => withoutHidden(snap ? thermalsOf(snap) : [], hidden),
    [snap, hidden],
  )
  const refinements = useMemo(
    () => withoutHidden(snap ? refinementsOf(snap) : [], hidden),
    [snap, hidden],
  )
  // What an agent proposes, drawn over the part; the change the person points at in the list
  // stands out from the others.
  const pointed = useUi((s) => s.pointed?.item ?? null)
  const ghosts = useMemo(() => {
    if (proposal === null) return []
    const drawn = (look: GlyphLook, keep: (item: { readonly id: string }) => boolean) => ({
      look,
      supports: supportsOf(proposal).filter(keep),
      loads: loadsOf(proposal).filter(keep),
      thermals: thermalsOf(proposal).filter(keep),
    })
    return pointed === null
      ? [drawn("proposed", () => true)]
      : [drawn("aside", (i) => i.id !== pointed), drawn("pointed", (i) => i.id === pointed)]
  }, [proposal, pointed])
  const byFace = useMemo(() => (surface ? trianglesByFace(surface) : null), [surface])
  const tessByFace = useMemo(() => (tess ? trianglesByFace(tess) : null), [tess])

  const deform = showResult && deformed ? scale : 0
  const looping = showResult && deformation === "animating"
  // The grid lies under the shape as drawn: a deformed result sags below the undeformed part.
  // Which way is up is the study's (study.set up); only the view turns (up-frame.ts).
  const up = upOf(snap)
  const floor = useMemo(
    () =>
      surface && geo
        ? floorBelow(
            surface.positions,
            showResult && result ? displacementOf(result) : null,
            deform,
            geo.diagonal,
            upComponent(up),
          )
        : 0,
    [surface, geo, showResult, result, deform, up],
  )

  // A point the agent looked at (the weakest spot) is where the cursor lands; else its faces.
  const agentAt =
    agentFocus?.at ??
    (agentFocus && tess && tessByFace && agentFocus.faces.length > 0
      ? facesCentroid(tess, tessByFace, agentFocus.faces)
      : null)

  const markups = snap?.markups
  const callouts = useMemo(() => {
    const mesh =
      field && result
        ? {
            key: result.key,
            positions: result.surface.positions,
            displacement: displacementOf(result),
          }
        : null
    // Review notes are pinned on the part whatever is drawn; over a result they ride its shape.
    const notes = noteCallouts(markups ?? [], (at) =>
      mesh ? vertexShift(mesh.positions, mesh.displacement, at) : [0, 0, 0],
    )
    const all =
      field && mesh && results
        ? [
            ...plotCallouts(field, probes, mesh),
            ...(field.model.excluded !== null
              ? singularCallouts(staticResultsOf(results.summary)?.singularities ?? [], mesh)
              : []),
            ...notes,
          ]
        : notes
    // A label on the side the section removed would point at nothing.
    if (plane === null) return all
    const kept = all.filter((c) => !removedBy(plane, c.at))
    // Probes on the cut face read the volume, numbered after the skin's.
    if (field === null || volume.state !== "ready") return kept
    const before = probes.filter((p) => p.resultKey === result?.key).length
    return [...kept, ...sectionCallouts(sectionProbes, field, volume.volume, plane, before)]
  }, [field, probes, sectionProbes, result, results, plane, volume, markups])
  /** Where a compact canvas has room for the part, between its panels and the view cube. */
  const room = useCallback(() => {
    const canvas = root.current?.querySelector("canvas") ?? null
    if (canvas === null || !isCompact(canvas.clientWidth)) return null
    const size = { width: canvas.clientWidth, height: canvas.clientHeight }
    return viewRoom(size, [...overlayRects(size, null), ...coveredRects(canvas)])
  }, [])
  const calloutEls = useRef(new Map<string, HTMLDivElement>())
  const agentMark = useRef<HTMLDivElement>(null)

  return (
    <div
      ref={root}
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
            <GroundGrid floor={floor} minor={colors.grid} major={colors.gridMajor} />
            <group rotation={UP_TURN[up]}>
              <LookTracker />
              <FaceXray surface={surface} byFace={byFace} color={colors.selected} />
              <PartMesh
                surface={surface}
                field={field}
                displacement={showResult && result ? displacementOf(result) : null}
                resultKey={showResult && result ? result.key : null}
                palette={colors.part}
                colormap={drawnMap}
                banded={banded}
                meshView={(meshView && showResult) || meshShown !== null}
                stale={
                  meshShown !== null
                    ? (generated?.stale ?? false)
                    : showResult && (results?.stale ?? false)
                }
                deform={deform}
                animate={looping}
                clip={plane}
              />
              {plane && volume.state === "ready" ? (
                <SectionCap
                  volume={volume.volume}
                  plane={plane}
                  field={field}
                  palette={colors.part}
                  colormap={drawnMap}
                  banded={banded}
                  meshView={meshView}
                  stale={results?.stale ?? false}
                  deform={deform}
                  animate={looping}
                />
              ) : null}
              {edges && geometry ? (
                <Edges
                  outlines={geometry.outlines}
                  result={showResult ? result : null}
                  color={colors.edge}
                  deform={deform}
                  animate={looping}
                  clip={plane}
                />
              ) : null}
              {geometry ? (
                <BodyOutline
                  surface={geometry.surface}
                  color={colors.preview}
                  result={showResult ? result : null}
                  deform={deform}
                  animate={looping}
                  clip={plane}
                />
              ) : null}
              {geometry && resultField?.model.undeformed ? (
                <UndeformedOutline outlines={geometry.outlines} color={colors.ghost} clip={plane} />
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
              {snap && !showResult ? (
                <RefineGlyphs
                  surface={tess}
                  byFace={tessByFace}
                  refinements={refinements}
                  color={colors.mesh}
                />
              ) : null}
              {snap && !showResult ? (
                <ThermalGlyphs
                  surface={tess}
                  byFace={tessByFace}
                  thermals={thermals}
                  diagonal={geo.diagonal}
                  centroid={geo.center}
                  color={colors.thermal}
                />
              ) : null}
              {snap && !showResult && draft ? (
                <>
                  <RefineGlyphs
                    draft
                    surface={tess}
                    byFace={tessByFace}
                    refinements={draft.refinements}
                    color={colors.selected}
                  />
                  <Glyphs
                    surface={tess}
                    byFace={tessByFace}
                    supports={draft.supports}
                    loads={draft.loads}
                    diagonal={geo.diagonal}
                    centroid={geo.center}
                    colors={{ fixture: colors.selected, load: colors.selected }}
                  />
                  <ThermalGlyphs
                    surface={tess}
                    byFace={tessByFace}
                    thermals={draft.thermals}
                    diagonal={geo.diagonal}
                    centroid={geo.center}
                    color={colors.selected}
                  />
                </>
              ) : null}
              {snap && !showResult
                ? ghosts.map((g) => (
                    <group key={g.look}>
                      <Glyphs
                        look={g.look}
                        surface={tess}
                        byFace={tessByFace}
                        supports={g.supports}
                        loads={g.loads}
                        diagonal={geo.diagonal}
                        centroid={geo.center}
                        colors={{ fixture: colors.fixture, load: colors.load }}
                      />
                      <ThermalGlyphs
                        look={g.look}
                        surface={tess}
                        byFace={tessByFace}
                        thermals={g.thermals}
                        diagonal={geo.diagonal}
                        centroid={geo.center}
                        color={colors.thermal}
                      />
                    </group>
                  ))
                : null}
              {tess && !showResult ? (
                <FreeMotionGhost surface={tess} diagonal={geo.diagonal} centre={geo.center} />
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
          </group>
          <OrbitControls makeDefault enableDamping={false} zoomToCursor />
          {/* Which drag orbits, pans or zooms: the chosen CAD preset (lib/navigation). */}
          <ViewNavigation />
          <CameraRig
            center={geo.center}
            radius={geo.radius}
            part={surface}
            up={up}
            room={room}
            panel={`${right ?? "none"}${field === null ? "" : " with a legend"}`}
            proposing={proposal !== null}
          />
          <TriadDriver svg={triad} up={up} />
          <FacePicker apiRef={picker} />
          <FrameDemand active={looping || agentWorking} />
          <ViewCube colors={colors.cube} margin={viewCubeMargin(layout)} />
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
          {/* The tree, the legend, the selection line, then the hint line when it has no room at the canvas's foot. */}
          <OverlayColumn layout={layout}>
            {sidebar}
            {meshField !== null && generated !== null ? (
              <Legend
                model={meshField.model}
                colormap={colormap}
                banded={banded}
                stale={generated.stale}
              />
            ) : null}
            {resultField && results && plot ? (
              <Legend
                model={resultField.model}
                colormap={colormap}
                banded={banded}
                stale={results.stale}
                {...(plot === "vonMises" ? { stress: { value: stress, onChange: setStress } } : {})}
                options={<PlotOptions model={resultField.model} plot={plot} deformed={deformed} />}
              />
            ) : null}
            <SelectionLine />
            <HintLine right={right} hasResult={showResult} placement="column" />
          </OverlayColumn>
          <Triad svg={triad} colors={colors.axes} layout={layout} />
          <ViewToolbar />
          {clip && showResult && result ? (
            <SectionPanel
              clip={clip}
              positions={result.surface.positions}
              volume={volumeRef === null ? "none" : volume.state}
            />
          ) : null}
          <HoverLabel labelRef={hoverLabel} />
          {byFace ? (
            <ViewportMenus root={root} picker={picker} surface={surface} byFace={byFace} />
          ) : null}
          <HintLine right={right} hasResult={showResult} />
        </>
      ) : null}
    </div>
  )
}
