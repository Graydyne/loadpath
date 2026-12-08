import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState } from "react"
import { BufferAttribute, BufferGeometry, Mesh, Triangle, Vector3 } from "three"
import { removedBy, type ClipPlane, type ColormapName } from "@loadpath/viewport"
import {
  buildSurfaceGeometry,
  createPartMaterial,
  FaceState,
  setPartClip,
  setPartColormap,
  setPartDisplay,
  setPartFrame,
  setPartPalette,
  setPartPixelRatio,
  writeFaceStates,
  writeSurfaceFields,
  type PartMaterial,
  type PartPalette,
} from "@loadpath/viewport/three"
import type { PlotField } from "../../lib/plot"
import { facesToTokens, tokenFaces } from "../../lib/selection"
import type { FaceId } from "@loadpath/contracts"
import { useSession } from "../../state/session-store"
import { editorOf, picksFaces } from "../../state/editor"
import { nextProbeId, previewFacesOf, useUi } from "../../state/ui-store"
import { deformAt } from "./frame"
import { buildTreeWhenIdle, bvhRaycast } from "./bvh-raycast"
import { additive } from "../../lib/navigation"
import { faceStateOf, type DrawnSurface } from "./scene-data"
import { facesAlong, PART_MESH, PICK_TABLES } from "./face-picks"
import { type ClickCycle, cycleClick } from "../../lib/click-cycle"

const CLICK_SLOP_PX = 4

interface Props {
  surface: DrawnSurface
  field: PlotField | null
  displacement: Float32Array | null
  /** The run the field belongs to; probes are placed against it. */
  resultKey: string | null
  palette: PartPalette
  colormap: ColormapName
  banded: boolean
  meshView: boolean
  /** The result is out of date (the study changed since the run): the contour fades. */
  stale: boolean
  /** Full deformation scale (0 = undeformed) and whether to loop it. */
  deform: number
  animate: boolean
  /** A section: the side the plane removes is not drawn, and not picked. */
  clip: ClipPlane | null
}

type Ui = ReturnType<typeof useUi.getState>

/** The UI state face highlighting reads; the part redraws when, and only when, one changes. */
const faceInputs = (s: Ui) => [s.mode, s.pick, s.selection, s.preview, s.hoverFace] as const
const faceInputsChanged = (s: Ui, prev: Ui) => {
  const a = faceInputs(s)
  const b = faceInputs(prev)
  return a.some((x, i) => x !== b[i])
}

/** Face state from UI + agent focus (`faceStateOf`: over a contour, only the agent's focus). */
function stateSource(faceIds: readonly FaceId[], contour: boolean) {
  return () => {
    const ui = useUi.getState()
    const ses = useSession.getState()
    const at = faceStateOf(
      {
        agent: new Set(ses.agentWorking ? ses.agentFocus?.faces : []),
        selected: new Set<FaceId>(ui.mode.kind === "editing" ? tokenFaces(ui.pick) : ui.selection),
        preview: new Set(previewFacesOf(ui)),
        hover: ui.hoverFace,
      },
      contour,
    )
    return (i: number): FaceState => {
      const f = faceIds[i]
      return f === undefined ? FaceState.none : at(f)
    }
  }
}

export function PartMesh({
  surface,
  field,
  displacement,
  resultKey,
  palette,
  colormap,
  banded,
  meshView,
  stale,
  deform,
  animate,
  clip,
}: Props) {
  const mesh = useRef<Mesh>(null)
  const built = useMemo(() => buildSurfaceGeometry(surface), [surface])
  const invalidate = useThree((s) => s.invalidate)
  const clock = useThree((s) => s.clock)
  const dpr = useThree((s) => s.viewport.dpr)
  // The shader material is a three.js object owned by this mesh: created once with the first
  // palette and colormap, then mutated in the effects below. Each write asks for a frame.
  const [material] = useState<PartMaterial>(() => createPartMaterial(palette, colormap))
  const dirty = useRef(true)

  useEffect(() => {
    const cancel = buildTreeWhenIdle(built.geometry)
    return () => {
      cancel()
      delete built.geometry.boundsTree
      built.geometry.dispose()
    }
  }, [built])
  // Select Other and the right-click menu read every face under the pointer through this.
  useEffect(() => {
    const m = mesh.current
    if (m === null) return
    PICK_TABLES.set(m, { ...built, positions: surface.positions, clip })
    return () => void PICK_TABLES.delete(m)
  }, [built, surface, clip])
  useEffect(() => () => material.dispose(), [material])
  useEffect(() => {
    setPartPalette(material, palette)
    invalidate()
  }, [material, palette, invalidate])
  useEffect(() => {
    setPartPixelRatio(material, dpr)
    invalidate()
  }, [material, dpr, invalidate])
  useEffect(() => {
    setPartColormap(material, colormap)
    invalidate()
  }, [material, colormap, invalidate])
  useEffect(() => {
    setPartDisplay(material, {
      contour: field !== null,
      bands: banded ? 10 : 0,
      meshLines: meshView ? 0.6 : 0,
      stale,
      isolate: field?.model.isolate === true,
    })
    invalidate()
  }, [material, field, banded, meshView, stale, invalidate])
  useEffect(() => {
    writeSurfaceFields(built, {
      ...(field ? { scalar: field.model.t, trusted: field.trusted } : {}),
      ...(displacement ? { displacement } : {}),
    })
    invalidate()
  }, [built, field, displacement, invalidate])
  useEffect(() => {
    setPartClip(material, clip)
    invalidate()
  }, [material, clip, invalidate])
  useEffect(() => {
    const t = clock.getElapsedTime()
    setPartFrame(material, t, deformAt(t, deform, animate))
    invalidate()
  }, [material, deform, animate, clock, invalidate])

  // Face highlight state follows the UI and session stores without re-rendering this component.
  // Re-subscribe when the geometry is rebuilt so the first frame of a new part redraws.
  useEffect(() => {
    dirty.current = built !== null
    const mark = () => {
      dirty.current = true
      invalidate()
    }
    const a = useUi.subscribe((s, p) => {
      if (faceInputsChanged(s, p)) mark()
    })
    const b = useSession.subscribe((s, p) => {
      if (s.agentFocus !== p.agentFocus || s.agentWorking !== p.agentWorking) mark()
    })
    invalidate()
    return () => {
      a()
      b()
    }
  }, [built, invalidate])

  const contour = field !== null
  const drawnWith = useRef<(() => (i: number) => FaceState) | null>(null)
  const source = useMemo(
    () => stateSource(built.faceIds as readonly FaceId[], contour),
    [built, contour],
  )

  // The shader draws position + displacement · deform, so hover, select and probe hit-test a
  // copy displaced the same way; otherwise a click on the deformed part picks the wrong spot.
  const picker = useMemo(() => {
    if (!displacement || deform === 0) return null
    const src = built.sourceVertex
    const out = new Float32Array(src.length * 3)
    for (let i = 0; i < src.length; i++) {
      const s = src[i] ?? 0
      for (let c = 0; c < 3; c++)
        out[i * 3 + c] =
          (surface.positions[s * 3 + c] ?? 0) + deform * (displacement[s * 3 + c] ?? 0)
    }
    const g = new BufferGeometry()
    g.setAttribute("position", new BufferAttribute(out, 3))
    g.computeBoundingSphere()
    return new Mesh(g)
  }, [built, surface, displacement, deform])
  useEffect(() => {
    if (picker === null) return
    const cancel = buildTreeWhenIdle(picker.geometry)
    return () => {
      cancel()
      delete picker.geometry.boundsTree
      picker.geometry.dispose()
    }
  }, [picker])
  const raycast = useMemo<Mesh["raycast"] | undefined>(
    () =>
      picker
        ? function (this: Mesh, ray, hits) {
            picker.matrixWorld.copy(this.matrixWorld)
            const from = hits.length
            bvhRaycast(picker, ray, hits)
            for (let i = from; i < hits.length; i++) {
              const h = hits[i]
              if (h) h.object = this
            }
          }
        : undefined,
    [picker],
  )
  useEffect(() => {
    const part = mesh.current
    if (part) part.raycast = raycast ?? ((ray, hits) => bvhRaycast(part, ray, hits))
  }, [raycast])

  useFrame((state) => {
    setPartFrame(
      material,
      state.clock.elapsedTime,
      deformAt(state.clock.elapsedTime, deform, animate),
    )
    // Switching between setup and a contour changes which highlights show: redraw them too.
    if (dirty.current || drawnWith.current !== source) {
      dirty.current = false
      drawnWith.current = source
      writeFaceStates(built, source())
    }
  })

  const faceAt = (e: ThreeEvent<PointerEvent | MouseEvent>): FaceId | null => {
    const t = e.faceIndex
    if (t === undefined || t === null) return null
    // The section's removed side is not drawn; the shader cuts the undeformed shape.
    if (clip !== null && mesh.current && e.face) {
      const k = built.sourceVertex[e.face.a] ?? 0
      const p = surface.positions
      if (removedBy(clip, [p[k * 3] ?? 0, p[k * 3 + 1] ?? 0, p[k * 3 + 2] ?? 0])) return null
    }
    return (built.faceIds[built.triangleFace[t] ?? -1] as FaceId | undefined) ?? null
  }

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    const f = faceAt(e)
    useUi.getState().setHoverFace(f)
  }

  // The last plain click on the part, so another at the same spot reaches the face behind.
  const lastClick = useRef<ClickCycle | null>(null)
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > CLICK_SLOP_PX) return
    const f = faceAt(e)
    // A hit on the side a section removed is no hit: the click goes on to the cut face behind.
    if (!f) return
    e.stopPropagation()
    const ui = useUi.getState()
    if (ui.mode.kind === "probing" && field && resultKey && e.face && mesh.current) {
      // The hit is on the shape as drawn (deformed when Deformed is on), so are the corners.
      const local = mesh.current.worldToLocal(e.point.clone())
      const pos = (picker?.geometry ?? built.geometry).getAttribute("position")
      const corner = (k: number) => new Vector3().fromBufferAttribute(pos, k)
      const { a, b, c } = e.face
      const w =
        new Triangle(corner(a), corner(b), corner(c)).getBarycoord(local, new Vector3()) ??
        new Vector3(1 / 3, 1 / 3, 1 / 3)
      const node = (k: number) => built.sourceVertex[k] ?? 0
      ui.addProbe({
        id: nextProbeId(),
        resultKey,
        nodes: [node(a), node(b), node(c)],
        weights: [w.x, w.y, w.z],
      })
      return
    }
    const snap = useSession.getState().snapshot
    // A fixture or load panel is choosing its patch's centre (and so its face).
    if (ui.mode.kind === "editing" && ui.mode.patch?.picking === true) {
      const at = mesh.current ? mesh.current.worldToLocal(e.point.clone()) : e.point
      ui.pickPatchCentre(f, [at.x, at.y, at.z])
      return
    }
    // The load panel is choosing the face or edge its direction is taken from.
    if (ui.mode.kind === "editing" && ui.mode.reference?.picking === true) {
      const at = mesh.current ? mesh.current.worldToLocal(e.point.clone()) : e.point
      ui.pickReference(f, [at.x, at.y, at.z])
      return
    }
    if (picksFaces(editorOf(ui.mode)) && snap) {
      const has = tokenFaces(ui.pick).includes(f)
      if (has)
        ui.setPick(ui.pick.filter((t) => (t.kind === "face" ? t.face !== f : !t.faces.includes(f))))
      else ui.setPick([...ui.pick, ...facesToTokens([f], snap)])
      return
    }
    const add = additive(e)
    if (add) {
      lastClick.current = null
      ui.toggleFace(f, add)
      return
    }
    // A plain click: the nearest face, or the next one back after a click at the same spot.
    const table = mesh.current ? PICK_TABLES.get(mesh.current) : undefined
    const hits = e.intersections.filter((h) => h.object === mesh.current)
    const under = table ? facesAlong(hits, table) : []
    if (under.length < 2 || under[0] !== f) {
      lastClick.current = null
      ui.toggleFace(f, add)
      return
    }
    const cycle = cycleClick(
      lastClick.current,
      { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, faces: under },
      ui.selection,
    )
    lastClick.current = cycle
    const picked = cycle.faces[cycle.at] ?? f
    if (cycle.at === 0) ui.toggleFace(picked, add)
    else ui.setSelection([picked])
  }

  return (
    <mesh
      ref={mesh}
      name={PART_MESH}
      geometry={built.geometry}
      material={material}
      onPointerMove={onMove}
      onPointerOut={() => useUi.getState().setHoverFace(null)}
      onClick={onClick}
    />
  )
}
