import type { Vec3 } from "@loadpath/contracts"

/** Three significant figures, no exponent for everyday magnitudes, "0" for float noise. */
export const num = (x: number): string => {
  if (!Number.isFinite(x)) return String(x)
  if (Math.abs(x) < 1e-12) return "0"
  if (Math.abs(x) >= 100) return String(Math.round(x))
  const p = x.toPrecision(3)
  return p.includes("e") ? x.toExponential(2) : String(Number(p))
}

/** A coordinate: millimetres to 2 decimals. */
const coord = (x: number): string => String(Number(x.toFixed(2)) + 0)

export const point = (v: Vec3): string => `(${v.map(coord).join(", ")})`

const AXES: readonly [string, Vec3][] = [
  ["+X", [1, 0, 0]],
  ["-X", [-1, 0, 0]],
  ["+Y", [0, 1, 0]],
  ["-Y", [0, -1, 0]],
  ["+Z", [0, 0, 1]],
  ["-Z", [0, 0, -1]],
]

/** "+Z" for an axis-aligned unit vector, else the rounded vector. */
export const direction = (v: Vec3): string => {
  const axis = AXES.find(([, a]) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2] > 0.9995)
  return axis === undefined
    ? `(${v.map((c) => String(Number(c.toFixed(3)) + 0)).join(", ")})`
    : axis[0]
}

/** Axis of a hole or boss: the sign is arbitrary, so "Z" rather than "+Z". */
export const axisName = (v: Vec3): string => {
  const d = direction(v)
  return d.length === 2 ? d.slice(1) : d
}

export const magnitude = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])

export const plural = (n: number, word: string, many = `${word}s`): string =>
  `${n} ${n === 1 ? word : many}`
