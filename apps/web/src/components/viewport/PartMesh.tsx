import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState } from "react"
import { BufferAttribute, BufferGeometry, Mesh, Triangle, Vector3 } from "three"
import type { ColormapName } from "@loadpath/viewport"
import {
  buildSurfaceGeometry,
  createPartMaterial,
  FaceState,
  setPartColormap,
  setPartDisplay,
  setPartFrame,
  setPartPalette,
  writeFaceStates,
  writeSurfaceFields,
  type PartMaterial,
  type PartPalette,
} from "@loadpath/viewport/three"
import type { PlotField } from "../../lib/plot"
import { facesToTokens, tokenFaces } from "../../lib/selection"
import type { FaceId } from "@loadpath/contracts"
import { useSession } from "../../state/session-store"
import { nextProbeId, useUi } from "../../state/ui-store"
import { deformAt } from "./frame"
import type { DrawnSurface } from "./scene-data"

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
  /** Full deformation scale (0 = undeformed) and whether to loop it. */
  deform: number
  animate: boolean
}

/** Face state from UI + agent focus. Higher states win (see FaceState). */
function stateSource(faceIds: readonly FaceId[]) {
  return () => {
    const ui = useUi.getState()
    const ses = useSession.getState()
    const selected = new Set<FaceId>(ui.editor ? tokenFaces(ui.pick) : ui.selection)
    const preview = new Set(ui.previewFaces)
    const agent = new Set(ses.agentWorking ? ses.agentFocus?.faces : [])
    return (i: number): FaceState => {
      const f = faceIds[i]
      if (f === undefined) return FaceState.none
      if (agent.has(f)) return FaceState.agent
      if (selected.has(f)) return FaceState.selected
      if (preview.has(f)) return FaceState.preview
      if (ui.hoverFace === f) return FaceState.hover
      return FaceState.none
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
  deform,
  animate,
}: Props) {
  const mesh = useRef<Mesh>(null)
  const built = useMemo(() => buildSurfaceGeometry(surface), [surface])
  const invalidate = useThree((s) => s.invalidate)
  const clock = useThree((s) => s.clock)
  // The shader material is a three.js object owned by this mesh: created once with the first
  // palette and colormap, then mutated in the effects below. Each write asks for a frame.
  const [material] = useState<PartMaterial>(() => createPartMaterial(palette, colormap))
  const dirty = useRef(true)

  useEffect(() => () => built.geometry.dispose(), [built])
  useEffect(() => () => material.dispose(), [material])
  useEffect(() => {
    setPartPalette(material, palette)
    invalidate()
  }, [material, palette, invalidate])
  useEffect(() => {
    setPartColormap(material, colormap)
    invalidate()
  }, [material, colormap, invalidate])
  useEffect(() => {
    setPartDisplay(material, {
      contour: field !== null,
      bands: banded ? 10 : 0,
      meshLines: meshView ? 0.6 : 0,
    })
    invalidate()
  }, [material, field, banded, meshView, invalidate])
  useEffect(() => {
    writeSurfaceFields(built, {
      ...(field ? { scalar: field.model.t, trusted: field.trusted } : {}),
      ...(displacement ? { displacement } : {}),
    })
    invalidate()
  }, [built, field, displacement, invalidate])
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
    const a = useUi.subscribe(mark)
    const b = useSession.subscribe((s, p) => {
      if (s.agentFocus !== p.agentFocus || s.agentWorking !== p.agentWorking) mark()
    })
    invalidate()
    return () => {
      a()
      b()
    }
  }, [built, invalidate])

  const source = useMemo(() => stateSource(built.faceIds as readonly FaceId[]), [built])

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
  useEffect(() => () => picker?.geometry.dispose(), [picker])
  const raycast = useMemo<Mesh["raycast"] | undefined>(
    () =>
      picker
        ? function (this: Mesh, ray, hits) {
            picker.matrixWorld.copy(this.matrixWorld)
            const from = hits.length
            Mesh.prototype.raycast.call(picker, ray, hits)
            for (let i = from; i < hits.length; i++) {
              const h = hits[i]
              if (h) h.object = this
            }
          }
        : undefined,
    [picker],
  )
  useEffect(() => {
    if (mesh.current) mesh.current.raycast = raycast ?? Mesh.prototype.raycast
  }, [raycast])

  useFrame((state) => {
    setPartFrame(
      material,
      state.clock.elapsedTime,
      deformAt(state.clock.elapsedTime, deform, animate),
    )
    if (dirty.current) {
      dirty.current = false
      writeFaceStates(built, source())
    }
  })

  const faceAt = (e: ThreeEvent<PointerEvent | MouseEvent>): FaceId | null => {
    const t = e.faceIndex
    if (t === undefined || t === null) return null
    return (built.faceIds[built.triangleFace[t] ?? -1] as FaceId | undefined) ?? null
  }

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    const f = faceAt(e)
    if (useUi.getState().hoverFace !== f) useUi.getState().set({ hoverFace: f })
  }

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > CLICK_SLOP_PX) return
    e.stopPropagation()
    const f = faceAt(e)
    if (!f) return
    const ui = useUi.getState()
    if (ui.probeMode && field && resultKey && e.face && mesh.current) {
      // The hit is on the shape as drawn (deformed when Deformed is on), so are the corners.
      const local = mesh.current.worldToLocal(e.point.clone())
      const pos = (picker?.geometry ?? built.geometry).getAttribute("position")
      const corner = (k: number) => new Vector3().fromBufferAttribute(pos, k)
      const { a, b, c } = e.face
      const w =
        new Triangle(corner(a), corner(b), corner(c)).getBarycoord(local, new Vector3()) ??
        new Vector3(1 / 3, 1 / 3, 1 / 3)
      const node = (k: number) => built.sourceVertex[k] ?? 0
      ui.set({
        probes: [
          ...ui.probes,
          {
            id: nextProbeId(),
            resultKey,
            nodes: [node(a), node(b), node(c)],
            weights: [w.x, w.y, w.z],
          },
        ],
      })
      return
    }
    const snap = useSession.getState().snapshot
    const pickable =
      ui.editor &&
      ui.editor.kind !== "material" &&
      ui.editor.kind !== "mesh" &&
      ui.editor.kind !== "study"
    if (pickable && snap) {
      const has = tokenFaces(ui.pick).includes(f)
      if (has)
        ui.set({
          pick: ui.pick.filter((t) => (t.kind === "face" ? t.face !== f : !t.faces.includes(f))),
        })
      else ui.set({ pick: [...ui.pick, ...facesToTokens([f], snap)] })
      return
    }
    ui.toggleFace(f, e.shiftKey || e.metaKey)
  }

  return (
    <mesh
      ref={mesh}
      geometry={built.geometry}
      material={material}
      onPointerMove={onMove}
      onPointerOut={() =>
        useUi.getState().hoverFace !== null && useUi.getState().set({ hoverFace: null })
      }
      onClick={onClick}
    />
  )
}
