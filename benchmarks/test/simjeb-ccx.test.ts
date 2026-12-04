import { describe, expect, it } from "vitest"
import { neighbourNodes, parseFrd, rbe3Forces, smoothNodes } from "../src/simjeb-ccx.ts"
import type { Vec3 } from "../src/simjeb-data.ts"

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** One fixed-width .frd node line: I10 id, then E12.5 values. */
const row = (id: number, values: number[]) =>
  ` -1${String(id).padStart(10)}${values
    .map((v) =>
      v
        .toExponential(5)
        .toUpperCase()
        .replace(/E([+-])(\d)$/, "E$10$2")
        .padStart(12),
    )
    .join("")}`

describe("the CalculiX reference on OptiStruct's mesh", () => {
  it("spreads an RBE3's force and moment over its nodes without changing either", () => {
    // An uneven ring of nodes around a hole, the reference point off the centroid.
    const points: Vec3[] = Array.from({ length: 11 }, (_, i) => {
      const a = (2 * Math.PI * i) / 11 + 0.1 * Math.sin(3 * i)
      return [10 * Math.cos(a), 10 * Math.sin(a), 4 * (i % 3)]
    })
    const ref: Vec3 = [1, -2, 3]
    const force: Vec3 = [-28276.2, 1200, 31403.9]
    const moment: Vec3 = [5000, -300, 564924.2]
    const forces = rbe3Forces(points, ref, force, moment)
    const total = forces.reduce<Vec3>((s, f) => [s[0] + f[0], s[1] + f[1], s[2] + f[2]], [0, 0, 0])
    const about = forces.reduce<Vec3>(
      (s, f, i) => {
        const p = points[i] ?? ref
        const m = cross([p[0] - ref[0], p[1] - ref[1], p[2] - ref[2]], f)
        return [s[0] + m[0], s[1] + m[1], s[2] + m[2]]
      },
      [0, 0, 0],
    )
    for (let k = 0; k < 3; k++) {
      expect(total[k]).toBeCloseTo(force[k] ?? NaN, 6)
      expect(about[k]).toBeCloseTo(moment[k] ?? NaN, 4)
    }
  })

  it("gives every node an equal share of a force at the centroid", () => {
    const points: Vec3[] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
    ]
    for (const f of rbe3Forces(points, [0, 0, 0], [0, 0, 8], [0, 0, 0])) {
      expect(f[0]).toBeCloseTo(0, 12)
      expect(f[1]).toBeCloseTo(0, 12)
      expect(f[2]).toBeCloseTo(2, 12)
    }
  })

  it("reads displacement and stress blocks per step from a .frd file", () => {
    const frd = [
      "    1PSTEP                         1           1           1",
      " -4  DISP        4    1",
      " -5  D1          1    2    1    0",
      row(7, [1.5, -2, 0.25]),
      row(12, [-0.001, 0, 3]),
      " -3",
      " -4  STRESS      6    1",
      row(7, [100, -50, 0, 12.5, 0, -3]),
      " -3",
      "    1PSTEP                         2           1           2",
      " -4  DISP        4    1",
      row(7, [9, 9, 9]),
      " -3",
      " -4  STRESS      6    1",
      row(7, [1, 2, 3, 4, 5, 6]),
      " -3",
    ].join("\n")
    const steps = parseFrd(frd)
    expect(steps).toHaveLength(2)
    expect(steps[0]?.disp.get(12)).toEqual([-0.001, 0, 3])
    expect(steps[0]?.stress.get(7)).toEqual([100, -50, 0, 12.5, 0, -3])
    expect(steps[1]?.disp.get(7)).toEqual([9, 9, 9])
  })
})

describe("where the C3D10 reference can be compared", () => {
  it("keeps nodes whose stress follows their neighbours and drops spikes at facet kinks", () => {
    // Node 1 sits among neighbours near 1250 MPa; node 9 spikes to 1800 among the same.
    const vonMises = new Map([
      [1, 1260],
      [2, 1240],
      [3, 1255],
      [4, 1230],
      [9, 1800],
    ])
    const neighbours = new Map([
      [1, [2, 3, 4]],
      [9, [2, 3, 4]],
    ])
    expect(smoothNodes([1, 9], vonMises, neighbours, 0.15)).toEqual([1])
  })

  it("finds each node's neighbours from the tetrahedra it shares", () => {
    const tets = Int32Array.from([1, 2, 3, 4, 1, 5, 6, 7])
    const near = neighbourNodes(tets, new Set([1, 5]))
    expect(near.get(1)?.toSorted()).toEqual([2, 3, 4, 5, 6, 7])
    expect(near.get(5)?.toSorted()).toEqual([1, 6, 7])
  })
})
