import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useRef } from "react"
import { spotFrame, type Triangles } from "@loadpath/viewport"
import { focusOrbit, poseAt, startMove, type Move, type Orbit } from "../../lib/camera-focus"
import { Vector3, type OrthographicCamera } from "three"
import type { Vec3 } from "@loadpath/viewport/three"

type ModelV3 = readonly [number, number, number]
import { useUi, type StandardView, type ViewAsk } from "../../state/ui-store"
import type { UpAxis } from "@loadpath/contracts"
import { nearestStandardDir, normalToDir } from "../../lib/normal-to"
import { useViewHistory } from "../../lib/view-history"
import { modelToWorldUp, worldToModelUp } from "../../lib/up-frame"
import { reducedMotion } from "./frame"

/** The fit view shows the part's bounding sphere at 1 / FIT_MARGIN of the screen's half. */
const FIT_MARGIN = 1.18

/** The part of drei's OrbitControls the rig uses. */
interface Controls {
  readonly target: Vector3
  update(): void
  addEventListener?(type: "start", listener: () => void): void
  removeEventListener?(type: "start", listener: () => void): void
}

// World is Y-up (model Z-up, rotated). Directions point from the target to the camera.
const VIEW_DIR: Record<StandardView, Vec3> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  iso: [1, 0.8, 1],
}

/** The view a part opens in: SolidWorks' and the headless renders' isometric. */
export const OPENING_VIEW: StandardView = "iso"

/** Where the camera is and what it looks at, once the rig has placed it. */
export interface HeldPose {
  readonly position: Vector3
  readonly target: Vector3
}

/**
 * The direction (target to camera, world axes, unit length) a view request places the camera
 * along. Fit keeps the direction the camera holds; before the rig has placed it for this part it
 * holds none worth keeping (the canvas's starting camera looks at the origin, not at the part), so
 * the part opens in OPENING_VIEW.
 */
export function placementDir(view: StandardView | "fit", held: HeldPose | null): Vector3 {
  if (view !== "fit") return new Vector3(...VIEW_DIR[view]).normalize()
  const dir = held === null ? null : held.position.clone().sub(held.target)
  return dir === null || dir.lengthSq() === 0
    ? new Vector3(...VIEW_DIR[OPENING_VIEW]).normalize()
    : dir.normalize()
}

/**
 * The camera's up vector for a view direction of any length: world Y, except straight down or up
 * (top and bottom views), where it is the model's Y so the part does not spin about the axis.
 */
export function viewUp(dir: Vector3): Vector3 {
  const y = dir.clone().normalize().y
  return Math.abs(y) > 0.99 ? new Vector3(0, 0, y > 0 ? -1 : 1) : new Vector3(0, 1, 0)
}

/** World (three.js, Y up) to the model's own axes, with the part's up axis (`up-frame.ts`). */
const toModelUp = (up: UpAxis, w: Vector3): ModelV3 => worldToModelUp(up, [w.x, w.y, w.z])

/** The pose the camera holds now, in model axes. */
function orbitNow(
  rig: { readonly camera: OrthographicCamera; readonly controls: Controls | null },
  up: UpAxis,
  fallbackTarget: Vector3,
): Orbit {
  const target = rig.controls?.target ?? fallbackTarget
  return {
    target: toModelUp(up, target),
    dir: toModelUp(up, rig.camera.position.clone().sub(target).normalize()),
    zoom: rig.camera.zoom,
  }
}

/** Put the camera on an orbit around `o.target`, `distance` away. */
function setOrbit(
  rig: { readonly camera: OrthographicCamera; readonly controls: Controls | null },
  distance: number,
  o: Orbit,
  up: UpAxis,
) {
  const { camera, controls } = rig
  const target = new Vector3(...modelToWorldUp(up, o.target))
  const dir = new Vector3(...modelToWorldUp(up, o.dir)).normalize()
  camera.up.copy(viewUp(dir))
  camera.position.copy(target).addScaledVector(dir, distance)
  camera.lookAt(target)
  camera.zoom = o.zoom
  camera.updateProjectionMatrix()
  if (controls) {
    controls.target.copy(target)
    controls.update()
  }
}

/**
 * Standard views, fit (F) and "show me this spot" requests from the UI store ("Show weakest
 * spot", an agent's view.focus). A spot is shown from a direction that sees it (`focusOrbit`),
 * easing there (`startMove`: gently from rest, at speed when it replaces a move under way), or
 * cutting under reduced motion. Any camera gesture stops the move
 * and is reported (`touchCamera`), so agents leave the camera to the user for a while.
 */
export function CameraRig({
  center,
  radius,
  part,
  up,
}: {
  center: Vec3
  radius: number
  /** The drawn surface in model coordinates, to find a direction that sees a spot. */
  part: Triangles | null
  /** Which model axis the view treats as up (the study's; `up-frame.ts`). */
  up: UpAxis
}) {
  const camera = useThree((s) => s.camera) as OrthographicCamera
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const move = useRef<Move | null>(null)
  /** False until the rig has placed the camera: the canvas's own pose is no view to keep. */
  const placed = useRef(false)
  const partRef = useRef(part)
  useEffect(() => {
    partRef.current = part
  }, [part])

  useFrame((state) => {
    const m = move.current
    if (m === null) return
    const { pose, done } = poseAt(m, performance.now())
    setOrbit({ camera: state.camera as OrthographicCamera, controls }, radius * 6, pose, up)
    if (done) move.current = null
    // Rendering is on demand: keep asking for frames until the camera lands.
    state.invalidate()
  })

  // A gesture takes the camera back from any move, and tells agents to leave it alone.
  useEffect(() => {
    if (!controls?.addEventListener) return
    const onStart = () => {
      move.current = null
      // Previous View goes back to where the gesture started.
      useViewHistory.getState().push(orbitNow({ camera, controls }, up, controls.target))
      useUi.getState().touchCamera()
    }
    controls.addEventListener("start", onStart)
    return () => controls.removeEventListener?.("start", onStart)
  }, [controls, camera, up])

  useEffect(() => {
    // OrbitControls registers itself after the first render. Place the camera once it has, so the
    // target the camera turns about is the part's centre, never the origin it starts with.
    if (controls === null) return
    const c = new Vector3(...modelToWorldUp(up, center))
    const toModel = (w: Vector3) => toModelUp(up, w)
    const fitZoom = () => {
      const size = get().size
      return Math.min(size.width, size.height) / (2 * radius * FIT_MARGIN)
    }
    const cut = (o: Orbit) => {
      move.current = null
      setOrbit({ camera, controls }, radius * 6, o, up)
      // The camera moved outside React; the canvas renders on demand.
      invalidate()
    }
    const now = () => orbitNow({ camera, controls }, up, c)
    /** Ease to `to` (cut under reduced motion), after noting the view it leaves for Previous View. */
    const glide = (to: Orbit, remember = true) => {
      const from = now()
      if (remember) useViewHistory.getState().push(from)
      if (reducedMotion()) cut(to)
      else {
        move.current = startMove(from, to, performance.now(), move.current)
        invalidate()
      }
    }
    // A standard view also fits, on purpose: SolidWorks' "Zoom to fit when changing to standard
    // views" option, on here because a study shows one part, which should never be left off screen.
    // Standard views and fit animate (SolidWorks' "View transition"); a new part cuts.
    let placeBy = cut
    const apply = (view: StandardView | "fit") => {
      const held = placed.current ? { position: camera.position, target: controls.target } : null
      placeBy({ target: toModel(c), dir: toModel(placementDir(view, held)), zoom: fitZoom() })
      placed.current = true
    }
    const ask = (a: ViewAsk) => {
      if (a.kind === "previous") {
        const back = useViewHistory.getState().pop()
        if (back !== null) glide(back, false)
        return
      }
      const from = now()
      if (a.kind === "frame") {
        const size = get().size
        glide({
          target: a.at,
          dir: from.dir,
          zoom: Math.min(size.width, size.height) / (2 * a.radius * FIT_MARGIN),
        })
        return
      }
      // Normal To: straight at the faces, the other side if already there; with none, the
      // nearest standard view. The whole part stays framed, as a focus frames it.
      const dir = a.normal === null ? nearestStandardDir(from.dir) : normalToDir(from, a.normal)
      const frame = a.at === null ? null : spotFrame(center, radius, a.at, 1 / FIT_MARGIN)
      glide({
        target: frame?.target ?? toModel(c),
        dir,
        zoom: fitZoom() * (frame?.zoom ?? 1),
      })
    }
    const focus = (at: Vec3) => {
      const target = controls.target
      const from: Orbit = {
        target: toModel(target),
        dir: toModel(camera.position.clone().sub(target).normalize()),
        zoom: camera.zoom,
      }
      const shown = partRef.current
      const whole = { centre: center, radius, fill: 1 / FIT_MARGIN }
      const frame = spotFrame(center, radius, at, whole.fill)
      const to =
        shown === null
          ? { target: frame.target, dir: from.dir, zoom: fitZoom() * frame.zoom }
          : focusOrbit(shown, at, { ...from, zoom: fitZoom() }, whole)
      glide(to)
    }
    apply(useUi.getState().viewRequest.view)
    // Views taken on another part, or the other way up, do not lead back anywhere.
    useViewHistory.getState().clear()
    placeBy = (o) => glide(o)
    return useUi.subscribe((s, p) => {
      if (s.viewRequest.seq !== p.viewRequest.seq) apply(s.viewRequest.view)
      if (s.focusRequest && s.focusRequest.seq !== p.focusRequest?.seq) focus(s.focusRequest.at)
      if (s.viewAsk && s.viewAsk.seq !== p.viewAsk?.seq) ask(s.viewAsk.ask)
    })
    // Re-fits when the part changes (center is memoised per tessellation), not on every resize.
  }, [camera, controls, get, invalidate, center, radius, up])

  return null
}
