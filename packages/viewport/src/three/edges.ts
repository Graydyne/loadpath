import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ShaderMaterial,
  Vector4,
  type ColorRepresentation,
} from "three"
import { type ClipPlane, clipUniform } from "../section"
import { floatAttribute } from "./attribute"

/** Feature edge polylines (xyz per point) and, optionally, a highlighted subset. */
export interface EdgeInput {
  readonly polylines: readonly Float32Array[]
}

/** Line-segment geometry with a `displacement` attribute filled by `writeEdgeDisplacement`. */
export function buildEdgeGeometry(input: EdgeInput): BufferGeometry {
  let segs = 0
  for (const p of input.polylines) segs += Math.max(0, p.length / 3 - 1)
  const pos = new Float32Array(segs * 6)
  let o = 0
  for (const p of input.polylines) {
    const n = p.length / 3
    for (let i = 0; i < n - 1; i++) {
      for (let c = 0; c < 6; c++) pos[o + c] = p[i * 3 + c] ?? 0
      o += 6
    }
  }
  const g = new BufferGeometry()
  g.setAttribute("position", new BufferAttribute(pos, 3))
  g.setAttribute("displacement", new BufferAttribute(new Float32Array(pos.length), 3))
  g.computeBoundingSphere()
  return g
}

/**
 * Give every edge vertex the displacement of its nearest surface vertex so feature edges
 * follow the deformed shape. Uses a uniform hash grid; O(n) for typical meshes.
 */
export function writeEdgeDisplacement(
  edges: BufferGeometry,
  surfacePositions: Float32Array,
  surfaceDisplacement: Float32Array,
  cell = 2,
) {
  const grid = new Map<string, number[]>()
  const key = (x: number, y: number, z: number) =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
  const nv = surfacePositions.length / 3
  for (let i = 0; i < nv; i++) {
    const k = key(
      surfacePositions[i * 3] ?? 0,
      surfacePositions[i * 3 + 1] ?? 0,
      surfacePositions[i * 3 + 2] ?? 0,
    )
    const list = grid.get(k)
    if (list) list.push(i)
    else grid.set(k, [i])
  }
  const pa = floatAttribute(edges, "position").array
  const { attribute: disp, array: da } = floatAttribute(edges, "displacement")
  for (let v = 0; v < pa.length / 3; v++) {
    const x = pa[v * 3] ?? 0
    const y = pa[v * 3 + 1] ?? 0
    const z = pa[v * 3 + 2] ?? 0
    const cx = Math.floor(x / cell)
    const cy = Math.floor(y / cell)
    const cz = Math.floor(z / cell)
    let best = -1
    let bestD = Infinity
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(`${cx + dx},${cy + dy},${cz + dz}`)
          if (!list) continue
          for (const i of list) {
            const d =
              ((surfacePositions[i * 3] ?? 0) - x) ** 2 +
              ((surfacePositions[i * 3 + 1] ?? 0) - y) ** 2 +
              ((surfacePositions[i * 3 + 2] ?? 0) - z) ** 2
            if (d < bestD) {
              bestD = d
              best = i
            }
          }
        }
    for (let c = 0; c < 3; c++)
      da[v * 3 + c] = best >= 0 ? (surfaceDisplacement[best * 3 + c] ?? 0) : 0
  }
  disp.needsUpdate = true
}

export type EdgeMaterial = ShaderMaterial & {
  uniforms: {
    uColor: { value: Color }
    uOpacity: { value: number }
    uDeform: { value: number }
    uClip: { value: Vector4 }
    uClipOn: { value: number }
  }
}

export function createEdgeMaterial(color: ColorRepresentation): EdgeMaterial {
  const uniforms = {
    uColor: { value: new Color(color) },
    uOpacity: { value: 1 },
    uDeform: { value: 0 },
    uClip: { value: new Vector4(0, 0, 1, 0) },
    uClipOn: { value: 0 },
  }
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 displacement;
      uniform float uDeform;
      uniform vec4 uClip;
      varying float vClip;
      void main() {
        vClip = dot(position, uClip.xyz) - uClip.w;
        vec4 mv = modelViewMatrix * vec4(position + displacement * uDeform, 1.0);
        mv.z += 0.02;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uClipOn;
      varying float vClip;
      void main() {
        if (uClipOn > 0.5 && vClip > 0.0) discard;
        gl_FragColor = vec4(uColor, uOpacity);
        #include <colorspace_fragment>
      }
    `,
  })
  // The material holds these same uniforms; this says their shape.
  return Object.assign(material, { uniforms })
}

export function setEdgeColor(m: EdgeMaterial, color: ColorRepresentation) {
  m.uniforms.uColor.value.set(color)
}

export function setEdgeDeform(m: EdgeMaterial, deform: number) {
  m.uniforms.uDeform.value = deform
}

/** Cut the edges by the section plane, as the part is (null: whole). */
export function setEdgeClip(m: EdgeMaterial, plane: ClipPlane | null) {
  m.uniforms.uClipOn.value = plane === null ? 0 : 1
  if (plane !== null) m.uniforms.uClip.value.set(...clipUniform(plane))
}
