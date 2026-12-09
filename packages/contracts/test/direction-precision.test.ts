import { describe, expect, it } from "vitest"
import {
  AXIS_LABELS,
  DIRECTION_INPUT_TOLERANCES,
  PRINTED_DIRECTION_ERROR,
  axisVector,
  dot,
  formatVector,
  normalise,
  printsAsAxis,
} from "../src"

/*
 * An agent types back the directions and axes a reply printed. A check on a typed direction that
 * is tighter than the printed precision refuses every copied value: a bearing load across a tilted
 * hole once could never be given, because axes print to 0.001 and the check wanted 1e-4.
 */

/** The vector an agent types after reading `v` in a reply. */
const typedBack = (v: readonly [number, number, number]) => {
  const [x = 0, y = 0, z = 0] = formatVector(v)
    .slice(1, -1)
    .split(", ")
    .map((s) => Number(s.replace("−", "-")))
  const unit = normalise([x, y, z])
  if (unit === null) throw new Error(`${formatVector(v)} reads back as zero`)
  return unit
}

/** A unit vector spread over the sphere, from a seed. */
const unitFrom = (k: number): readonly [number, number, number] => {
  const z = 1 - (2 * (k + 0.5)) / 2000
  const r = Math.sqrt(1 - z * z)
  const phi = k * 2.399963
  return [r * Math.cos(phi), r * Math.sin(phi), z]
}

/** A unit vector `angle` radians off +Z, towards +X. */
const tilted = (angle: number) => [Math.sin(angle), 0, Math.cos(angle)]

describe("direction tolerances against printed precision", () => {
  it.each(Object.entries(DIRECTION_INPUT_TOLERANCES))(
    "accepts what a reply printed when checking %s",
    (_, tolerance) => {
      // Twice the printed error at least, so a copied value passes with room to spare.
      expect(tolerance).toBeGreaterThan(2 * PRINTED_DIRECTION_ERROR)
    },
  )

  it("bounds how far a printed direction is from the true one", () => {
    let worst = 0
    for (let k = 0; k < 2000; k++) {
      const v = unitFrom(k)
      worst = Math.max(worst, Math.acos(Math.min(1, dot(v, typedBack(v)))))
    }
    expect(worst).toBeGreaterThan(PRINTED_DIRECTION_ERROR / 4)
    expect(worst).toBeLessThanOrEqual(PRINTED_DIRECTION_ERROR)
  })

  it("prints a direction as an axis only as close as printed digits could show", () => {
    const z = axisVector("+Z")
    expect(printsAsAxis(tilted(PRINTED_DIRECTION_ERROR / 2), z)).toBe(true)
    // 1.8° off Z once printed as "Z": a direction typed square to that missed by 1.8°.
    expect(printsAsAxis(tilted((1.8 * Math.PI) / 180), z)).toBe(false)
    expect(AXIS_LABELS.filter((l) => printsAsAxis(z, axisVector(l)))).toEqual(["+Z"])
  })
})
