import {
  type PatchFrame,
  type PatchShape,
  type TargetSelectorSchema,
  type Vec3,
  parseQuantityField,
  patchFrame,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { Token } from "./selection"

/** A support's or load's target as commands carry it: a selector, or a patch on one face. */
export type TargetJson = typeof TargetSelectorSchema.Encoded
export type PatchJson = Extract<TargetJson, { readonly patch: unknown }>["patch"]

/**
 * The patch a fixture or load panel is setting: part of one flat face, a disc or a rectangle
 * about a centre clicked on that face. The face itself is the panel's selection box.
 */
export interface PatchEdit {
  readonly shape: "disc" | "rectangle"
  /** The centre on the face, mm; null until a point on the face is clicked. */
  readonly center: Vec3 | null
  readonly radius: string
  readonly width: string
  readonly height: string
  /** While true, the next click on the part sets the centre and the face. */
  readonly picking: boolean
}

export const NEW_PATCH: PatchEdit = {
  shape: "disc",
  center: null,
  radius: "5 mm",
  width: "20 mm",
  height: "10 mm",
  picking: true,
}

/** The patch a command target is, or null for any other target. */
export const patchJsonOf = (target: TargetJson | undefined): PatchJson | null =>
  typeof target === "object" && "patch" in target ? target.patch : null

/** The patch editor's state for an existing patch target. */
export const patchEditOf = (patch: PatchJson): PatchEdit => ({
  ...NEW_PATCH,
  shape: patch.radius === undefined ? "rectangle" : "disc",
  center: [...patch.center],
  radius: patch.radius ?? NEW_PATCH.radius,
  width: patch.size?.[0] ?? NEW_PATCH.width,
  height: patch.size?.[1] ?? NEW_PATCH.height,
  picking: false,
})

const millimetres = (text: string): number | null => {
  const parsed = parseQuantityField(text, "length", "positive")
  return Result.isSuccess(parsed) ? parsed.success.value : null
}

/** A patch's shape in mm; null while a size does not parse. */
export function patchShapeOf(patch: PatchJson): PatchShape | null {
  if (patch.radius !== undefined) {
    const radius = millimetres(patch.radius)
    return radius === null ? null : { kind: "disc", radius }
  }
  const [w, h] = patch.size ?? ["", ""]
  const width = millimetres(w)
  const height = millimetres(h)
  return width === null || height === null ? null : { kind: "rectangle", width, height }
}

/** The face a selection box's one token names, as a patch's `on`; null unless exactly one face. */
const onOf = (tokens: readonly Token[]): string | null => {
  const [only, ...rest] = tokens
  if (only === undefined || rest.length > 0) return null
  if (only.kind === "face") return only.face
  return only.faces.length === 1 && only.query !== true ? only.name : null
}

/** The target a patch editor sends, or why it cannot yet (in the panel's footer words). */
export function patchTarget(
  edit: PatchEdit,
  tokens: readonly Token[],
): { readonly target: TargetJson } | { readonly reason: string } {
  const on = onOf(tokens)
  if (on === null) return { reason: "A patch goes on one flat face: pick just one." }
  if (edit.center === null) return { reason: "Click a point on the face for the patch's centre." }
  const center = edit.center
  if (edit.shape === "disc")
    return millimetres(edit.radius) === null
      ? { reason: "Fix the patch's radius." }
      : { target: { patch: { on, center, radius: edit.radius } } }
  return millimetres(edit.width) === null || millimetres(edit.height) === null
    ? { reason: "Fix the patch's sides." }
    : { target: { patch: { on, center, size: [edit.width, edit.height] } } }
}

/** Where a patch is drawn: its centre, shape and frame on a face of outward `normal`. */
export interface PatchDrawing {
  readonly center: Vec3
  readonly shape: PatchShape
  readonly frame: PatchFrame
}

export function patchDrawing(patch: PatchJson, normal: Vec3): PatchDrawing | null {
  const shape = patchShapeOf(patch)
  const frame = patchFrame(normal)
  return shape === null || frame === null ? null : { center: [...patch.center], shape, frame }
}
