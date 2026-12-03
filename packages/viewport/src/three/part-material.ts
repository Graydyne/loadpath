import { HATCH_AT, HATCH_DIM } from "../fields"
import { ABOVE_T } from "../plot"
import {
  Color,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  UnsignedByteType,
  type ColorRepresentation,
} from "three"
import { colormapTable, type ColormapName } from "../colormap"

export function createColormapTexture(name: ColormapName): DataTexture {
  const size = 256
  const tex = new DataTexture(colormapTable(name, size), size, 1, RGBAFormat, UnsignedByteType)
  tex.colorSpace = SRGBColorSpace
  tex.magFilter = LinearFilter
  tex.minFilter = LinearFilter
  tex.needsUpdate = true
  return tex
}

/** Colours the part material needs, taken from theme tokens by the caller. */
export interface PartPalette {
  base: ColorRepresentation
  hover: ColorRepresentation
  selected: ColorRepresentation
  agent: ColorRepresentation
  preview: ColorRepresentation
  meshLine: ColorRepresentation
  /** Values above the legend range (e.g. a singular peak clipped out of the scale). */
  above: ColorRepresentation
}

const vertexShader = /* glsl */ `
  attribute vec3 bary;
  attribute float faceState;
  attribute float scalar;
  attribute float trusted;
  attribute vec3 displacement;
  uniform float uDeform;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vBary;
  varying float vState;
  varying float vScalar;
  varying float vTrusted;
  void main() {
    vec3 p = position + displacement * uDeform;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = -mv.xyz;
    vNormal = normalize(normalMatrix * normal);
    vBary = bary;
    vState = faceState;
    vScalar = scalar;
    vTrusted = trusted;
    gl_Position = projectionMatrix * mv;
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uHover;
  uniform vec3 uSelected;
  uniform vec3 uAgent;
  uniform vec3 uPreview;
  uniform vec3 uMeshLine;
  uniform vec3 uAbove;
  uniform sampler2D uColormap;
  uniform float uContour;   // 0 = shaded part, 1 = result contour
  uniform float uBands;     // 0 = smooth, n = banded
  uniform float uMesh;      // mesh line opacity
  uniform float uTime;
  uniform float uOrtho;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vBary;
  varying float vState;
  varying float vScalar;
  varying float vTrusted;

  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 v = uOrtho > 0.5 ? vec3(0.0, 0.0, 1.0) : normalize(vView);

    // Studio lighting: soft key from upper left, cool fill, hemisphere ambient.
    vec3 key = normalize(vec3(-0.45, 0.65, 0.62));
    vec3 fill = normalize(vec3(0.7, -0.2, 0.45));
    float dKey = max(dot(n, key), 0.0);
    float dFill = max(dot(n, fill), 0.0);
    float hemi = 0.5 + 0.5 * n.y;
    vec3 h = normalize(key + v);
    float spec = pow(max(dot(n, h), 0.0), 48.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);

    vec3 albedo = uBase;
    float shade;
    if (uContour > 0.5) {
      float t = clamp(vScalar, 0.0, 1.0);
      if (uBands > 0.5) t = (floor(min(t, 0.99999) * uBands) + 0.5) / uBands;
      albedo = vScalar > ${ABOVE_T.toFixed(4)} ? uAbove : texture2D(uColormap, vec2(t, 0.5)).rgb;
      // Excluded singular regions: neutral grey hatching, by the shared HATCH_AT rule (fields.ts)
      // on the interpolated trust flag, never on the value, so no rim of a false colour.
      if (vTrusted <= ${HATCH_AT.toFixed(3)}) {
        float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 10.0));
        albedo = mix(uAbove, uAbove * ${HATCH_DIM.toFixed(3)}, stripe);
      }
      shade = 0.62 + 0.30 * dKey + 0.10 * dFill + 0.05 * hemi;
      spec *= 0.12;
    } else {
      shade = 0.30 + 0.62 * dKey + 0.16 * dFill + 0.14 * hemi;
      spec *= 0.22;
    }

    vec3 col = albedo * shade + vec3(spec) + rim * 0.05;

    // Face state overlays.
    float s = vState;
    if (s > 3.5) {
      float pulse = 0.5 + 0.5 * sin(uTime * 4.0);
      col = mix(col, uAgent, 0.45 + 0.2 * pulse);
      col += uAgent * rim * 0.6;
    } else if (s > 2.5) {
      col = mix(col, uSelected, 0.55);
      col += uSelected * rim * 0.35;
    } else if (s > 1.5) {
      col = mix(col, uPreview, 0.4);
    } else if (s > 0.5) {
      col = mix(col, uHover, 0.28);
    }

    // Mesh lines from barycentrics: anti-aliased, constant width in pixels.
    if (uMesh > 0.0) {
      vec3 d = fwidth(vBary);
      vec3 a = smoothstep(vec3(0.0), d * 1.1, vBary);
      float line = 1.0 - min(min(a.x, a.y), a.z);
      col = mix(col, uMeshLine, line * uMesh);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

export type PartMaterial = ShaderMaterial & {
  uniforms: {
    uBase: { value: Color }
    uHover: { value: Color }
    uSelected: { value: Color }
    uAgent: { value: Color }
    uPreview: { value: Color }
    uMeshLine: { value: Color }
    uAbove: { value: Color }
    uColormap: { value: DataTexture }
    uContour: { value: number }
    uBands: { value: number }
    uMesh: { value: number }
    uTime: { value: number }
    uDeform: { value: number }
    uOrtho: { value: number }
  }
}

export function createPartMaterial(
  palette: PartPalette,
  colormap: ColormapName = "rainbow",
): PartMaterial {
  const m = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uBase: { value: new Color(palette.base) },
      uHover: { value: new Color(palette.hover) },
      uSelected: { value: new Color(palette.selected) },
      uAgent: { value: new Color(palette.agent) },
      uPreview: { value: new Color(palette.preview) },
      uMeshLine: { value: new Color(palette.meshLine) },
      uAbove: { value: new Color(palette.above) },
      uColormap: { value: createColormapTexture(colormap) },
      uContour: { value: 0 },
      uBands: { value: 0 },
      uMesh: { value: 0 },
      uTime: { value: 0 },
      uDeform: { value: 0 },
      uOrtho: { value: 1 },
    },
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  return m as PartMaterial
}

export function setPartPalette(m: PartMaterial, p: PartPalette) {
  m.uniforms.uBase.value.set(p.base)
  m.uniforms.uHover.value.set(p.hover)
  m.uniforms.uSelected.value.set(p.selected)
  m.uniforms.uAgent.value.set(p.agent)
  m.uniforms.uPreview.value.set(p.preview)
  m.uniforms.uMeshLine.value.set(p.meshLine)
  m.uniforms.uAbove.value.set(p.above)
}

export function setPartColormap(m: PartMaterial, name: ColormapName) {
  m.uniforms.uColormap.value.dispose()
  m.uniforms.uColormap.value = createColormapTexture(name)
}

/** How the part is drawn: shaded or contour, banding, mesh lines. */
export interface PartDisplay {
  readonly contour: boolean
  /** Number of colour bands; 0 = smooth. */
  readonly bands: number
  /** Mesh line opacity, 0..1. */
  readonly meshLines: number
}

export function setPartDisplay(m: PartMaterial, d: PartDisplay) {
  m.uniforms.uContour.value = d.contour ? 1 : 0
  m.uniforms.uBands.value = Math.max(0, Math.round(d.bands))
  m.uniforms.uMesh.value = Math.min(1, Math.max(0, d.meshLines))
}

/** Per-frame values: clock (agent pulse) and deformation multiplier. */
export function setPartFrame(m: PartMaterial, seconds: number, deform: number) {
  m.uniforms.uTime.value = seconds
  m.uniforms.uDeform.value = deform
}
