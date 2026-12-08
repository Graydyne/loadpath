import { parseField, type QuantityKind } from "./quantity"

/** Shift moves ten times faster, Alt ten times finer (FEA values need both). */
export interface ScrubMods {
  readonly shift: boolean
  readonly alt: boolean
}

/** What each held key multiplies the step by; the shortcut sheet and hints read it from here. */
export const SCRUB_FACTOR: { readonly [K in keyof ScrubMods]: number } = { shift: 10, alt: 0.1 }

const SPLIT = /^\s*(-?\d+(?:\.\d+)?(?:e-?\d+)?)\s*(.*)$/i

/**
 * The step per pixel of a value, in the value's own unit: two orders below its magnitude, so
 * "500 N" moves 1 N a pixel and "1.5 mm" 0.01 mm. It comes from the value, so a caller cannot
 * pass a step that disagrees with the unit.
 */
export function scrubStep(value: number, mods: ScrubMods): number {
  const mag = value === 0 ? 0 : Math.floor(Math.log10(Math.abs(value)))
  const base = 10 ** (Math.max(mag, -3) - 2)
  return base * (mods.shift ? SCRUB_FACTOR.shift : 1) * (mods.alt ? SCRUB_FACTOR.alt : 1)
}

/**
 * The text after scrubbing `start` by `pixels` (or by arrow-key steps). Keeps the unit as typed,
 * rounds to the step, and returns null when the result is not a valid value for the field
 * (for example below zero for a positive quantity), so the field keeps its last good text.
 */
export function scrubText(
  start: string,
  kind: QuantityKind,
  pixels: number,
  mods: ScrubMods,
): string | null {
  const m = SPLIT.exec(start)
  if (!m || !parseField(start, kind).ok) return null
  const value = Number(m[1])
  const unit = m[2] ?? ""
  const step = scrubStep(value, mods)
  const digits = Math.max(0, -Math.floor(Math.log10(step)))
  // A field value, typed back into the input and parsed, so plain digits rather than display
  // formatting (no grouping, ASCII minus).
  const next = Math.round((value + pixels * step) * 10 ** digits) / 10 ** digits
  const text = unit ? `${next} ${unit}` : `${next}`
  return parseField(text, kind).ok ? text : null
}
