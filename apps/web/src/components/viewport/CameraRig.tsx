import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useRef } from "react"
import { spotFrame, type Triangles } from "@loadpath/viewport"
import {
  alongAt,
  focusOrbit,
  poseAt,
  startMove,
  type Move,
  type Orbit,
} from "../../lib/camera-focus"
import { framing } from "../../lib/view-room"
import type { Rect } from "../../lib/label-layout"
import { CAMERA_GRACE_MS } from "@loadpath/session-core"
import { Vector3, type OrthographicCamera } from "three"
import type { Vec3 } from "@loadpath/viewport/three"

type ModelV3 = readonly [number, number, number]
import { useUi, type StandardView, type ViewAsk } from "../../state/ui-store"
import type { UpAxis } from "@loadpath/contracts"
import { nearestStandardDir, normalToDir } from "../../lib/normal-to"
import { useViewHistory } from "../../lib/view-history"
import { modelToWorldUp, worldToModelUp } from "../../lib/up-frame"
import { reducedMotion } from "./frame"
import { isCompact } from "../../lib/panels"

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

/** Where the picture sits, px right and down of the canvas's centre. */
type Shift = readonly [number, number]

/** Move the picture without moving the camera, so it still turns about the part. */
function setShift(
  camera: OrthographicCamera,
  size: { readonly width: number; readonly height: number },
  [x, y]: Shift,
) {
  if (x === 0 && y === 0) camera.clearViewOffset()
  else camera.setViewOffset(size.width, size.height, -x, -y, size.width, size.height)
}

/**
 * Standard views, fit (F) and "show me this spot" requests from the UI store ("Show weakest
 * spot", an agent's view.focus). A spot is shown from a direction that sees it (`focusOrbit`),
 * easing there (`startMove`: gently from rest, at speed when it replaces a move under way), or
 * cutting under reduced motion. Any camera gesture stops the move
 * and is reported (`touchCamera`), so agents leave the camera to the user for a while.
 *
 * `room` says where a compact canvas has room for the part (null: all of it). There the fitted view
 * is fitted again when the window or the open panel changes, until the person moves the camera.
 */
export function CameraRig({
  center,
  radius,
  part,
  up,
  room,
  panel,
  proposing,
}: {
  center: Vec3
  radius: number
  /** The drawn surface in model coordinates, to find a direction that sees a spot. */
  part: Triangles | null
  /** Which model axis the view treats as up (the study's; `up-frame.ts`). */
  up: UpAxis
  /** The box the panels leave clear, measured now; null to use the whole canvas. */
  room: () => Rect | null
  /** What is open over the canvas: a change of it changes the room. */
  panel: string
  /** An agent's proposal is drawn on the part, waiting for the person. */
  proposing: boolean
}) {
  const camera = useThree((s) => s.camera) as OrthographicCamera
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const move = useRef<Move | null>(null)
  /** False until the rig has placed the camera: the canvas's own pose is no view to keep. */
  const placed = useRef(false)
  /** The view is the one the rig fitted: nobody has moved it or asked for a spot since. */
  const fitted = useRef(false)
  const shift = useRef<{ from: Shift; to: Shift; now: Shift }>({
    from: [0, 0],
    to: [0, 0],
    now: [0, 0],
  })
  const refit = useRef<((by: "cut" | "glide") => void) | null>(null)
  const partRef = useRef(part)
  useEffect(() => {
    partRef.current = part
  }, [part])

  useFrame((state) => {
    const m = move.current
    if (m === null) return
    const now = performance.now()
    const { pose, done } = poseAt(m, now)
    const { from, to } = shift.current
    const k = alongAt(m, now)
    shift.current.now = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]
    setShift(state.camera as OrthographicCamera, state.size, shift.current.now)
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
    /** The px the part may fill; the next move takes the picture to where they are. */
    const place = () => {
      const frame = framing(get().size, room())
      shift.current = { from: shift.current.now, to: frame.shift, now: shift.current.now }
      return frame.side
    }
    const fitZoom = () => place() / (2 * radius * FIT_MARGIN)
    const cut = (o: Orbit) => {
      move.current = null
      shift.current.now = shift.current.to
      setShift(camera, get().size, shift.current.now)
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
      fitted.current = true
    }
    refit.current = (by) => {
      const to = { target: toModel(c), dir: now().dir, zoom: fitZoom() }
      if (by === "cut") cut(to)
      else glide(to, false)
      fitted.current = true
    }
    const ask = (a: ViewAsk) => {
      fitted.current = false
      if (a.kind === "previous") {
        const back = useViewHistory.getState().pop()
        if (back !== null) glide(back, false)
        return
      }
      const from = now()
      if (a.kind === "frame") {
        glide({ target: a.at, dir: from.dir, zoom: place() / (2 * a.radius * FIT_MARGIN) })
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
      fitted.current = false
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
      if (s.cameraTouchedAt !== p.cameraTouchedAt) fitted.current = false
      if (s.viewRequest.seq !== p.viewRequest.seq) apply(s.viewRequest.view)
      if (s.focusRequest && s.focusRequest.seq !== p.focusRequest?.seq) focus(s.focusRequest.at)
      if (s.viewAsk && s.viewAsk.seq !== p.viewAsk?.seq) ask(s.viewAsk.ask)
    })
    // Re-fits when the part changes (center is memoised per tessellation), not on every resize.
  }, [camera, controls, get, invalidate, center, radius, up, room])

  // A compact canvas: the room for the part changed with the window or the open panel.
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  const last = useRef({ width, height, panel, proposing: false, compact: false })
  useEffect(() => {
    if (controls === null) return
    // The panels are laid out by the frame after the change.
    const frame = requestAnimationFrame(() => {
      const was = last.current
      const compact = isCompact(width)
      const resized = was.width !== width || was.height !== height
      last.current = { width, height, panel, proposing, compact }
      if (!compact && !was.compact) return
      const reopened = was.panel !== panel || was.proposing !== proposing
      if (!resized && !reopened && was.compact === compact) return
      // A proposal is shown where it acts, unless the person has just moved the camera: the grace
      // an agent's view.focus gives them.
      const shown =
        proposing &&
        !was.proposing &&
        Date.now() - useUi.getState().cameraTouchedAt >= CAMERA_GRACE_MS
      if (fitted.current || shown) refit.current?.(resized || !was.compact ? "cut" : "glide")
    })
    return () => cancelAnimationFrame(frame)
  }, [controls, width, height, panel, proposing])

  return null
}
