import { OrbitControls } from "@react-three/drei"
import { Canvas, useFrame, useThree } from "@react-three/fiber"
import { type ReactNode, useEffect, useLayoutEffect, useMemo } from "react"
import { Box3, type OrthographicCamera, Vector3 } from "three"
import {
  type CompareMode,
  type PreviousResultsSnapshot,
  runBrief,
  runCaption,
  staticResultsOf,
} from "@loadpath/contracts"
import { COMPARE_WORDS, deformationOf, plotColormap } from "@loadpath/viewport"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Button } from "@/components/ui/button"
import {
  compareWaiting,
  comparedFields,
  differenceBlocked,
  differenceField,
} from "../../lib/compare"
import type { OverlayLayout } from "../../lib/panels"
import { drawnPlot, type PlotField } from "../../lib/plot"
import { UP_TURN, upOf } from "../../lib/up-frame"
import { displacementOf, type ResultScene } from "../../state/scene-loader"
import { useSession, wantPrevious } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Legend } from "./Legend"
import { OverlayColumn } from "./OverlayColumn"
import { PartMesh } from "./PartMesh"
import { MODEL_ROTATION, bounds } from "./scene-data"
import { viewportColors } from "./theme-colors"

/*
 * Compare with previous run: the run before the last one beside the last one, one camera for
 * both (one canvas drawn twice, each half through the same camera) and one legend range
 * (lib/compare), each run's verdict and peak under its half and what changed above. Or this run
 * minus the previous one, when both have the same mesh. The study tree and panels stay usable.
 */

const ISO = new Vector3(1, 0.8, 1).normalize()

const PARTS = "compare-parts"
const paneName = (i: number) => `compare-pane-${i}`

/** Frame both parts once, isometric, the whole of each inside its half. */
function FitBoth({ halves }: { halves: number }) {
  const get = useThree((s) => s.get)
  // OrbitControls registers itself after mounting: frame again once it is there.
  const ready = useThree((s) => s.controls !== null)
  useLayoutEffect(() => {
    if (!ready) return
    const { scene, size, invalidate } = get()
    const camera = get().camera as OrthographicCamera
    const controls = get().controls as { target: Vector3; update: () => void } | null
    const group = scene.getObjectByName(PARTS)
    if (group === undefined) return
    const box = new Box3().setFromObject(group)
    const center = box.getCenter(new Vector3())
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-6)
    camera.position.copy(center).addScaledVector(ISO, radius * 4)
    camera.lookAt(center)
    camera.zoom = (0.8 * Math.min(size.width / halves, size.height)) / (2 * radius)
    camera.updateProjectionMatrix()
    controls?.target.copy(center)
    controls?.update()
    invalidate()
    // Framed once per comparison; the person's orbit and zoom are theirs after that.
  }, [get, halves, ready])
  return null
}

/** Draw each pane's group in its own part of the canvas through the one camera. */
function SplitRender({ panes }: { panes: number }) {
  useFrame(({ gl, scene, camera, size }) => {
    const cam = camera as OrthographicCamera
    const groups = Array.from({ length: panes }, (_, i) => scene.getObjectByName(paneName(i)))
    const w = size.width / panes
    const saved = { left: cam.left, right: cam.right }
    gl.setScissorTest(true)
    groups.forEach((_, i) => {
      groups.forEach((g, j) => {
        if (g) g.visible = i === j
      })
      gl.setViewport(i * w, 0, w, size.height)
      gl.setScissor(i * w, 0, w, size.height)
      cam.left = -w / 2
      cam.right = w / 2
      cam.updateProjectionMatrix()
      gl.render(scene, cam)
    })
    for (const g of groups) if (g) g.visible = true
    cam.left = saved.left
    cam.right = saved.right
    cam.updateProjectionMatrix()
    gl.setScissorTest(false)
    gl.setViewport(0, 0, size.width, size.height)
  }, 1)
  return null
}

interface Pane {
  readonly caption: string
  readonly scene: ResultScene
  readonly field: PlotField
}

/** What the view draws: two panes on one scale, or one pane of the change. */
interface CompareDrawing {
  readonly panes: readonly Pane[]
  readonly legend: PlotField
}

export function CompareView({
  layout,
  sidebar = null,
}: {
  /** How the docks share this canvas (lib/panels `overlayLayout` of its width). */
  layout: OverlayLayout
  sidebar?: ReactNode
}) {
  const snap = useSession((s) => s.snapshot)
  const current = useSession((s) => s.results)
  const previous = useSession((s) => s.previous)
  const theme = useUi((s) => s.theme)
  const plot = useUi((s) => s.plot)
  const stress = useUi((s) => s.stress)
  const fos = useUi((s) => s.fos)
  const colormap = useUi((s) => s.colormap)
  const banded = useUi((s) => s.banded)
  const deformation = useUi((s) => s.deformation)
  const deformScale = useUi((s) => s.deformScale)
  const ranges = useUi((s) => s.ranges)
  const mode = useUi((s) => s.compare) ?? "side-by-side"
  const setCompare = useUi((s) => s.setCompare)
  const colors = useMemo(() => viewportColors(theme), [theme])

  useEffect(() => {
    wantPrevious(true)
    return () => wantPrevious(false)
  }, [])

  const results = snap?.results ?? null
  const before: PreviousResultsSnapshot | null = snap?.previousResults ?? null
  const drawn = plot === null ? null : drawnPlot(plot, stress, fos)
  const blocked = before === null ? null : differenceBlocked(drawn, before)
  const shown: CompareMode =
    mode === "difference" && blocked === null ? "difference" : "side-by-side"

  const drawing = useMemo((): CompareDrawing | null => {
    if (drawn === null || results === null || before === null) return null
    if (current === null || previous === null) return null
    if (current.key !== results.skin?.positions || previous.key !== before.skin?.positions)
      return null
    const maxDisp = staticResultsOf(results.summary)?.peaks.displacement.value ?? 0
    const diagonal = bounds(current.surface.positions).diagonal
    const scale = deformationOf(deformScale, maxDisp, diagonal).scale
    const view = {
      deformation: deformation === "undeformed" ? null : { scale, auto: deformScale === "auto" },
      range: plot === null ? "auto" : (ranges[plot] ?? "auto"),
    }
    const now = runCaption("This run", runBrief(results.summary, results.finishedAt))
    if (shown === "difference") {
      const field = differenceField(drawn, previous, current, view)
      return field === null
        ? null
        : { panes: [{ caption: now, scene: current, field }], legend: field }
    }
    const pair = comparedFields(
      drawn,
      { scene: previous, summary: before.summary },
      { scene: current, summary: results.summary },
      view,
    )
    if (pair === null) return null
    return {
      panes: [
        {
          caption: runCaption("Previous run", runBrief(before.summary, before.finishedAt)),
          scene: previous,
          field: pair.previous,
        },
        { caption: now, scene: current, field: pair.current },
      ],
      legend: pair.current,
    }
  }, [drawn, plot, results, before, current, previous, shown, deformation, deformScale, ranges])

  const up = upOf(snap)
  const n = drawing?.panes.length ?? 0
  const waiting = compareWaiting(drawn, before)
  const drawnMap = drawing ? plotColormap(drawing.legend.model, colormap) : colormap

  return (
    <div
      className="viewport-bg absolute inset-0 select-none"
      aria-label="Compare with previous run"
    >
      {drawing ? (
        <Canvas
          frameloop="demand"
          orthographic
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          camera={{ position: [120, 100, 120], zoom: 4, near: -5000, far: 5000 }}
          aria-label="The two runs, side by side"
        >
          <ambientLight intensity={0.55} />
          <directionalLight position={[-60, 120, 80]} intensity={1.6} />
          <directionalLight position={[80, -20, 40]} intensity={0.4} />
          <group name={PARTS} rotation={MODEL_ROTATION}>
            <group rotation={UP_TURN[up]}>
              {drawing.panes.map((pane, i) => (
                <group key={pane.scene.key} name={paneName(i)}>
                  <PartMesh
                    surface={pane.scene.surface}
                    field={pane.field}
                    displacement={displacementOf(pane.scene)}
                    resultKey={pane.scene.key}
                    palette={colors.part}
                    colormap={drawnMap}
                    banded={banded}
                    meshView={false}
                    stale={false}
                    deform={pane.field.model.deformation?.scale ?? 0}
                    animate={false}
                    clip={null}
                  />
                </group>
              ))}
            </group>
          </group>
          <OrbitControls makeDefault enableDamping={false} zoomToCursor />
          <FitBoth key={`${shown}-${n}`} halves={n} />
          <SplitRender panes={n} />
        </Canvas>
      ) : null}

      <OverlayColumn layout={layout}>
        {sidebar}
        {drawing ? (
          <Legend
            model={drawing.legend.model}
            colormap={colormap}
            banded={banded}
            stale={results?.stale ?? false}
          />
        ) : null}
      </OverlayColumn>

      <div className="float corner-smooth pointer-events-auto absolute top-3 left-1/2 z-10 flex max-w-[min(640px,60%)] -translate-x-1/2 flex-col gap-1.5 rounded-xl px-3 py-2">
        <p className="text-sm text-pretty">
          {before === null
            ? "There is no earlier run to compare with. Change the study and run it again."
            : before.comparison.sentence}
        </p>
        <div className="flex items-center gap-2">
          <ToggleGroup
            aria-label="Compare how"
            variant="outline"
            size="sm"
            value={[shown]}
            onValueChange={(v: string[]) => {
              const next = v[0]
              if (next === "side-by-side" || next === "difference") setCompare(next)
            }}
          >
            <ToggleGroupItem value="side-by-side">{COMPARE_WORDS["side-by-side"]}</ToggleGroupItem>
            <ToggleGroupItem value="difference" disabled={blocked !== null}>
              {COMPARE_WORDS.difference}
            </ToggleGroupItem>
          </ToggleGroup>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setCompare(null)}>
            Stop comparing
          </Button>
        </div>
        {blocked !== null && before !== null ? (
          <p className="text-sm text-pretty">No difference plot: {blocked}</p>
        ) : null}
      </div>

      {drawing ? (
        <div className="pointer-events-none absolute right-0 bottom-3 left-0 z-10 flex">
          {drawing.panes.map((pane) => (
            <p key={pane.caption} className="flex-1 px-4 text-center text-sm font-medium">
              {shown === "difference" ? `${pane.caption}, minus the previous run` : pane.caption}
            </p>
          ))}
        </div>
      ) : waiting === null ? null : (
        <p role="status" className="absolute inset-0 flex items-center justify-center text-sm">
          {waiting}
        </p>
      )}
    </div>
  )
}
