import { useThree } from "@react-three/fiber"
import { useEffect } from "react"
import {
  type Mesh,
  MOUSE,
  Raycaster,
  Spherical,
  Vector2,
  Vector3,
  type Object3D,
  type OrthographicCamera,
} from "three"
import {
  MIDDLE_DOUBLE_CLICK_MS,
  NAV_PRESETS,
  navButton,
  navMode,
  orbitControlsAction,
  viewKeyAction,
  wheelPan,
  type ViewKeyAction,
} from "../../lib/navigation"
import { useUi } from "../../state/ui-store"

/** The part of three's OrbitControls this drives. */
interface Controls {
  readonly domElement: HTMLElement | null
  readonly target: Vector3
  mouseButtons: { LEFT: MOUSE; MIDDLE: MOUSE; RIGHT: MOUSE }
  zoomSpeed: number
  zoomToCursor: boolean
  update(): void
}

/** A middle press that moves less than this (px) is a click. */
const CLICK_SLOP = 4

/** Keys only mean the view when nothing else holds the focus: the page, or the 3D view itself. */
function viewHasKeys(t: EventTarget | null, view: HTMLElement): boolean {
  return t === document.body || t === null || (t instanceof Node && view.contains(t))
}

/** Turn, pan, roll or zoom the camera about the controls' target, as a view key asks. */
function applyKey(a: ViewKeyAction, camera: OrthographicCamera, controls: Controls) {
  const target = controls.target
  if (a.kind === "zoom") {
    camera.zoom *= a.factor
    camera.updateProjectionMatrix()
  } else if (a.kind === "roll") {
    // Turn "up" about the line of sight; OrbitControls keeps looking with it.
    const sight = target.clone().sub(camera.position).normalize()
    camera.up.applyAxisAngle(sight, (a.deg * Math.PI) / 180)
    camera.lookAt(target)
  } else if (a.kind === "orbit") {
    const offset = camera.position.clone().sub(target)
    const s = new Spherical().setFromVector3(offset)
    s.theta -= (a.azimuthDeg * Math.PI) / 180
    s.phi = Math.min(Math.max(s.phi + (a.polarDeg * Math.PI) / 180, 1e-4), Math.PI - 1e-4)
    camera.position.copy(target).add(new Vector3().setFromSpherical(s))
  } else {
    const height = (camera.top - camera.bottom) / camera.zoom
    const width = (camera.right - camera.left) / camera.zoom
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    const move = right.multiplyScalar(a.x * width).addScaledVector(up, -a.y * height)
    camera.position.add(move)
    target.add(move)
  }
  controls.update()
}

/**
 * Turn about what is under the pointer: move the orbit's centre along the line of sight to the
 * depth of the part's surface there. The picture does not move (the camera is orthographic), but
 * the orbit now turns about that depth, not the part's middle, so a zoomed-in spot stays near.
 */
function pivotAtPointer(
  e: PointerEvent,
  el: HTMLElement,
  camera: OrthographicCamera,
  controls: Controls,
  scene: Object3D,
) {
  const r = el.getBoundingClientRect()
  const ndc = new Vector2(
    ((e.clientX - r.left) / r.width) * 2 - 1,
    -((e.clientY - r.top) / r.height) * 2 + 1,
  )
  const ray = new Raycaster()
  ray.setFromCamera(ndc, camera)
  const hit = ray.intersectObjects(scene.children, true).find((h) => (h.object as Mesh).isMesh)
  if (!hit) return
  const sight = controls.target.clone().sub(camera.position).normalize()
  const depth = hit.point.clone().sub(controls.target).dot(sight)
  controls.target.addScaledVector(sight, depth)
  camera.position.addScaledVector(sight, depth)
  controls.update()
}

/**
 * The view's mouse and keyboard navigation, as the chosen CAD preset says (lib/navigation): which
 * drag orbits, pans or zooms; the wheel's direction; a middle double-click zooms to fit; the view
 * keys (`viewKeyAction`); Space opens the standard views menu. A click without a drag still selects
 * or probes: the part ignores a click that moved.
 */
export function ViewNavigation() {
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const camera = useThree((s) => s.camera) as OrthographicCamera
  const invalidate = useThree((s) => s.invalidate)
  const scene = useThree((s) => s.scene)

  useEffect(() => {
    const el = controls?.domElement
    if (!controls || !el) return
    const preset = () => NAV_PRESETS[useUi.getState().navPreset]
    let press: { x: number; y: number } | null = null
    let lastMiddleClick = 0

    // Runs before OrbitControls' own listener on the same element (capture at the target).
    const onPointerDown = (e: PointerEvent) => {
      controls.zoomSpeed = 1
      const button = navButton(e.button)
      if (button === null) return
      const mode = navMode(preset(), button, e)
      controls.mouseButtons[button === "left" ? "LEFT" : button === "middle" ? "MIDDLE" : "RIGHT"] =
        orbitControlsAction(mode, e)
      if (mode === "orbit") pivotAtPointer(e, el, camera, controls, scene)
      if (e.button === 1) press = { x: e.clientX, y: e.clientY }
    }
    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 1 || press === null) return
      const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y)
      press = null
      if (moved > CLICK_SLOP) return
      if (e.timeStamp - lastMiddleClick <= MIDDLE_DOUBLE_CLICK_MS) {
        lastMiddleClick = 0
        useUi.getState().requestView("fit")
      } else lastMiddleClick = e.timeStamp
    }
    // A middle press would start the browser's autoscroll.
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault()
    }
    // Wheel and two-finger scroll zoom at the pointer (OrbitControls); a pinch arrives as a wheel
    // with Ctrl held and always zooms the natural way. Shift + scroll pans instead.
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        e.stopImmediatePropagation()
        const scrollPan = wheelPan(e, el.clientHeight)
        applyKey({ kind: "pan", ...scrollPan }, camera, controls)
        useUi.getState().touchCamera()
        invalidate()
        return
      }
      controls.zoomSpeed = preset().wheelForwardZoomsOut && !e.ctrlKey ? -1 : 1
      controls.zoomToCursor = !useUi.getState().zoomAboutCentre
    }
    const onKey = (e: KeyboardEvent) => {
      if (!viewHasKeys(e.target, el)) return
      if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        const ui = useUi.getState()
        ui.setOpen("views", !ui.viewsOpen)
        return
      }
      const a = viewKeyAction(e)
      if (a === null) return
      e.preventDefault()
      applyKey(a, camera, controls)
      useUi.getState().touchCamera()
      invalidate()
    }
    el.addEventListener("pointerdown", onPointerDown, { capture: true })
    el.addEventListener("pointerup", onPointerUp)
    el.addEventListener("mousedown", onMouseDown)
    el.addEventListener("wheel", onWheel, { capture: true, passive: false })
    window.addEventListener("keydown", onKey)
    return () => {
      el.removeEventListener("pointerdown", onPointerDown, { capture: true })
      el.removeEventListener("pointerup", onPointerUp)
      el.removeEventListener("mousedown", onMouseDown)
      el.removeEventListener("wheel", onWheel, { capture: true })
      window.removeEventListener("keydown", onKey)
    }
  }, [controls, camera, invalidate, scene])

  return null
}
