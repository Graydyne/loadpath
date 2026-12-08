/*
 * How the view cube's faces are painted. The cube is drawn unlit, so its shading is baked in: the
 * top lightest, the sides darker, the bottom darkest, as a lit cube reads (SolidCraft's navigator
 * shades each face by how squarely it meets the eye; this fixes the light above the part).
 */

/** The cube's faces in three.js box order (+X, −X, +Y, −Y, +Z, −Z), world Y up. */
export const CUBE_FACES = ["Right", "Left", "Top", "Bottom", "Front", "Back"] as const
export type CubeFace = (typeof CUBE_FACES)[number]

/** How much of the face colour each face keeps. */
export const CUBE_SHADE: Record<CubeFace, number> = {
  Top: 1,
  Front: 0.88,
  Left: 0.88,
  Right: 0.78,
  Back: 0.78,
  Bottom: 0.7,
}

const channels = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** `hex` darkened to `shade` of itself, as #rrggbb. */
export function shaded(hex: string, shade: number): string {
  return `#${channels(hex)
    .map((c) =>
      Math.round(c * shade)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`
}
