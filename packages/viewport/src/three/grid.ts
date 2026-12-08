import {
  Color,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector2,
  Vector3,
  type ColorRepresentation,
} from "three"
import { type GridFrame, type GridLevel, type GridWidths } from "../grid"

/*
 * The ground grid as a shader on one square: each pixel asks `gridAt` (../grid.ts) how strongly
 * it is inked, so lines stay crisp at any zoom and fade smoothly from the middle of the view. The
 * GLSL below is that function, line for line; the headless renderer calls the TypeScript one.
 */

export type GridMaterial = ShaderMaterial & {
  uniforms: {
    uLevel0: { value: Vector3 }
    uLevel1: { value: Vector3 }
    uCentre: { value: Vector2 }
    uExtent: { value: number }
    uFloor: { value: number }
    uFade: { value: Vector2 }
    uWidths: { value: Vector2 }
    uMinor: { value: Color }
    uMajor: { value: Color }
  }
}

/** The square the grid is drawn on, scaled and placed by the shader from the frame. */
export const gridGeometry = (): PlaneGeometry => new PlaneGeometry(2, 2)

/**
 * Drawn first and under everything (no depth test or write): the part paints over it from any
 * side, as in the headless picture. Custom blending keeps it in the opaque pass, where its
 * renderOrder puts it first; alpha is written as coverage so the page's background shows through.
 */
export function createGridMaterial(
  minor: ColorRepresentation,
  major: ColorRepresentation,
): GridMaterial {
  const uniforms = {
    uLevel0: { value: new Vector3(1, 1, 1) },
    uLevel1: { value: new Vector3(0, 0, 0) },
    uCentre: { value: new Vector2() },
    uExtent: { value: 1 },
    uFloor: { value: 0 },
    uFade: { value: new Vector2(0, 1) },
    uWidths: { value: new Vector2(0.7, 1) },
    uMinor: { value: new Color(minor) },
    uMajor: { value: new Color(major) },
  }
  const material = new ShaderMaterial({
    transparent: false,
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `
      uniform vec2 uCentre;
      uniform float uExtent;
      uniform float uFloor;
      varying vec2 vPlane;
      void main() {
        vPlane = uCentre + position.xy * uExtent;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(vPlane, uFloor, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLevel0;
      uniform vec3 uLevel1;
      uniform vec2 uCentre;
      uniform vec2 uFade;
      uniform vec2 uWidths;
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      varying vec2 vPlane;

      float coverage(float d, float w) {
        return clamp(min(d + 0.5, w * 0.5) - max(d - 0.5, -w * 0.5), 0.0, 1.0);
      }
      bool isMultiple(float x, float s) {
        float r = x / s;
        return abs(r - floor(r + 0.5)) < 1e-3;
      }
      float majorOf(float k) {
        return mod(floor(k + 0.5), 5.0) < 0.5 ? 1.0 : 0.0;
      }
      // level: (step, share, own); other: the other level, step 0 when there is none.
      vec2 levelInk(vec3 level, vec3 other, float total, float x, float px) {
        if (level.x <= 0.0) return vec2(0.0);
        float k = floor(x / level.x + 0.5);
        float at = k * level.x;
        bool shared = other.x > 0.0 && isMultiple(at, other.x);
        float major = shared
          ? (majorOf(k) * level.y + majorOf(at / other.x) * other.y) / total
          : majorOf(k);
        float weight = shared ? min(1.0, total) : level.z;
        float w = uWidths.x + (uWidths.y - uWidths.x) * major;
        float dense = clamp((level.x / px - 2.0) / 4.0, 0.0, 1.0);
        return vec2(coverage(abs(x - at) / px, w) * weight * dense, major);
      }
      vec2 axisInk(float x, float px) {
        float total = uLevel0.y + uLevel1.y;
        vec2 a = levelInk(uLevel0, uLevel1, total, x, px);
        vec2 b = levelInk(uLevel1, uLevel0, total, x, px);
        return b.x > a.x ? b : a;
      }
      void main() {
        float d = length(vPlane - uCentre);
        float fade = d <= uFade.x ? 1.0
          : (d >= uFade.y || uFade.y <= uFade.x) ? 0.0
          : (uFade.y - d) / (uFade.y - uFade.x);
        if (fade <= 0.0) discard;
        vec2 fw = fwidth(vPlane);
        vec2 u = axisInk(vPlane.x, fw.x);
        vec2 v = axisInk(vPlane.y, fw.y);
        vec2 ink = v.x > u.x ? v : u;
        float alpha = ink.x * fade;
        if (alpha <= 0.0) discard;
        gl_FragColor = vec4(mix(uMinor, uMajor, ink.y), alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  // The material holds these same uniforms; this says their shape.
  return Object.assign(material, { uniforms })
}

const levelUniform = (target: Vector3, level: GridLevel | undefined) =>
  level === undefined ? target.set(0, 0, 0) : target.set(level.step, level.share, level.own)

/** Point the material at a view's grid; `widths` in device pixels. */
export function setGridFrame(m: GridMaterial, frame: GridFrame, widths: GridWidths) {
  const u = m.uniforms
  levelUniform(u.uLevel0.value, frame.levels[0])
  levelUniform(u.uLevel1.value, frame.levels[1])
  u.uCentre.value.set(frame.centre[0], frame.centre[1])
  u.uExtent.value = frame.extent
  u.uFloor.value = frame.floor
  u.uFade.value.set(frame.fade.start, frame.fade.end)
  u.uWidths.value.set(widths.minor, widths.major)
}

export function setGridColors(
  m: GridMaterial,
  minor: ColorRepresentation,
  major: ColorRepresentation,
) {
  m.uniforms.uMinor.value.set(minor)
  m.uniforms.uMajor.value.set(major)
}
