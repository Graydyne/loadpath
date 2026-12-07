import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState } from "react"
import { type Mesh, Triangle, Vector3 } from "three"
import type { VolumeRef } from "@loadpath/contracts"
import {
  blendField,
  blendFlags,
  sectionCap,
  type ClipPlane,
  type ColormapName,
} from "@loadpath/viewport"
import {
  buildSurfaceGeometry,
  createPartMaterial,
  setPartColormap,
  setPartDisplay,
  setPartFrame,
  setPartPalette,
  setPartPixelRatio,
  type PartMaterial,
  type PartPalette,
} from "@loadpath/viewport/three"
import type { PlotField } from "../../lib/plot"
import { sectionAnchor, volumeValues } from "../../lib/section-probe"
import { nextProbeId, useUi } from "../../state/ui-store"
import { getClient } from "../../state/session-store"
import { loadVolumeScene, type VolumeScene } from "../../state/scene-loader"
import { deformAt } from "./frame"

/** A press that moved further than this (px) was an orbit, not a click. */
const CLICK_SLOP_PX = 4

/** The volume a section needs, loaded only while one is open. */
export type VolumeLoad =
  | { readonly state: "none" }
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly volume: VolumeScene }
  | { readonly state: "failed"; readonly error: string }

/** The volume blobs of `ref`, fetched when `wanted` turns on and dropped with the run. */
export function useVolume(ref: VolumeRef | null, wanted: boolean): VolumeLoad {
  const [loaded, setLoaded] = useState<
    { key: string; volume: VolumeScene } | { key: string; error: string } | null
  >(null)
  const key = ref?.positions ?? null
  useEffect(() => {
    const client = getClient()
    if (!wanted || ref === null || client === null || loaded?.key === ref.positions) return
    const abort = new AbortController()
    loadVolumeScene(client, ref, abort.signal).then(
      (volume) => setLoaded({ key: ref.positions, volume }),
      (e: unknown) => {
        if (abort.signal.aborted) return
        setLoaded({ key: ref.positions, error: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => abort.abort()
  }, [ref, wanted, loaded])
  if (!wanted || key === null) return { state: "none" }
  if (loaded === null || loaded.key !== key) return { state: "loading" }
  return "volume" in loaded
    ? { state: "ready", volume: loaded.volume }
    : { state: "failed", error: loaded.error }
}

/**
 * The cut face of a section: the volume's elements sliced by the plane, coloured from the volume
 * field on the plot's own scale (`model.tOf`), so the inside of the wall reads like its skin.
 * Hatched where the stress is not trusted, as on the skin.
 */
export function SectionCap({
  volume,
  plane,
  field,
  palette,
  colormap,
  banded,
  meshView,
  stale,
  deform,
  animate,
}: {
  volume: VolumeScene
  plane: ClipPlane
  field: PlotField | null
  palette: PartPalette
  colormap: ColormapName
  banded: boolean
  meshView: boolean
  stale: boolean
  deform: number
  animate: boolean
}) {
  const cap = useMemo(() => sectionCap(volume, plane), [volume, plane])
  const built = useMemo(() => {
    const values = field === null ? null : volumeValues(field.plot, volume)
    const hatched = field?.model.hatched ?? null
    const trusted = hatched === null ? null : blendFlags(cap.blend, volume.trusted)
    return buildSurfaceGeometry(
      {
        positions: cap.positions,
        indices: cap.indices,
        triangleFace: new Uint32Array(cap.indices.length / 3),
        faceIds: ["section"],
      },
      {
        ...(values !== null && field !== null
          ? { scalar: Float32Array.from(blendField(cap.blend, values), field.model.tOf) }
          : {}),
        ...(trusted === null ? {} : { trusted: Float32Array.from(trusted) }),
        displacement: blendField(cap.blend, volume.displacement, 3),
      },
    )
  }, [cap, volume, field])
  const invalidate = useThree((s) => s.invalidate)
  const dpr = useThree((s) => s.viewport.dpr)
  const [material] = useState<PartMaterial>(() => createPartMaterial(palette, colormap))
  useEffect(() => () => built.geometry.dispose(), [built])
  useEffect(() => () => material.dispose(), [material])
  useEffect(() => {
    setPartPalette(material, palette)
    setPartPixelRatio(material, dpr)
    setPartColormap(material, colormap)
    setPartDisplay(material, {
      contour: field !== null,
      bands: banded ? 10 : 0,
      meshLines: meshView ? 0.6 : 0,
      stale,
    })
    invalidate()
  }, [material, palette, dpr, colormap, field, banded, meshView, stale, invalidate])
  useFrame((s) => {
    setPartFrame(material, s.clock.elapsedTime, deformAt(s.clock.elapsedTime, deform, animate))
  })
  const mesh = useRef<Mesh>(null)
  // Probing, a click on the cut face reads the plot inside the wall there (lib/section-probe).
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    const ui = useUi.getState()
    if (ui.mode.kind !== "probing" || field === null || !e.face || mesh.current === null) return
    if (e.delta > CLICK_SLOP_PX) return
    e.stopPropagation()
    const local = mesh.current.worldToLocal(e.point.clone())
    const pos = built.geometry.getAttribute("position")
    const corner = (k: number) => new Vector3().fromBufferAttribute(pos, k)
    const { a, b, c } = e.face
    const w =
      new Triangle(corner(a), corner(b), corner(c)).getBarycoord(local, new Vector3()) ??
      new Vector3(1 / 3, 1 / 3, 1 / 3)
    const source = (k: number) => built.sourceVertex[k] ?? 0
    ui.addSectionProbe({
      id: nextProbeId(),
      volumeKey: volume.key,
      ...sectionAnchor(cap.blend, [source(a), source(b), source(c)], [w.x, w.y, w.z]),
    })
  }
  return cap.indices.length === 0 ? null : (
    <mesh
      ref={mesh}
      geometry={built.geometry}
      material={material}
      renderOrder={1}
      onClick={onClick}
    />
  )
}
