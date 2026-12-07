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

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
