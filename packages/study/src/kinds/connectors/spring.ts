import {
  type Vec3,
  cross,
  dot,
  formatNumber,
  loadpathError,
  normalise,
  scale,
  sub,
  vecLength,
} from "@loadpath/contracts"
import { Result } from "effect"
import { targetFaces } from "../../model"
import { type ConnectorStudy, centroidOf, facesOf } from "./types"

/*
 * A spring between two sets of faces (assemblies spec 07). Its axis runs between the two ends'
 * centroids; when they coincide (a pad on a pad) it is the faces' shared normal. Both spiders are
 * referenced at the midpoint, so a shear spring acts at one point and makes no couple.
 */

const across = (axis: Vec3): Vec3 => {
  const least = [0, 1, 2].reduce(
    (m, k) => (Math.abs(axis[k] ?? 0) < Math.abs(axis[m] ?? 0) ? k : m),
    0,
  )
  const e: Vec3 = [least === 0 ? 1 : 0, least === 1 ? 1 : 0, least === 2 ? 1 : 0]
  return normalise(cross(axis, e)) ?? [0, 1, 0]
}

const text = (q: { readonly text: string }) => q.text

export const SPRING_STUDY: ConnectorStudy<"spring"> = {
  label: "Spring",
  selectors: (c) => [c.from, c.to],
  short: (c, on) => `Spring ${text(c.axial)}${on === "" ? "" : ` between ${on}`}`,
  loadsPart: () => false,
  plan: (c, targets, geometry) => {
    const [ta, tb] = targets
    const a = ta === undefined ? [] : facesOf(geometry, targetFaces(ta))
    const b = tb === undefined ? [] : facesOf(geometry, targetFaces(tb))
    if (a.length === 0 || b.length === 0)
      return Result.fail(
        loadpathError("InvalidCommand", "A spring needs faces at both ends.", "Give from and to."),
      )
    const from = centroidOf(a)
    const to = centroidOf(b)
    const gap = vecLength(sub(to, from))
    const tolerance = 1e-4 * geometry.diagonal
    let axis: Vec3 | null = gap > tolerance ? scale(sub(to, from), 1 / gap) : null
    if (axis === null) {
      // Coincident centres (a pad on a pad): the faces' shared normal, if they have one.
      const normals = [...a, ...b].map((f) => (f.kind === "plane" ? f.normal : null))
      const first = normals[0]
      const shared =
        first !== null &&
        first !== undefined &&
        normals.every((n) => n !== null && Math.abs(dot(n, first)) > Math.cos((1 * Math.PI) / 180))
      if (!shared || first === null || first === undefined)
        return Result.fail(
          loadpathError(
            "InvalidCommand",
            `The spring's two ends have the same centre (within ${formatNumber(tolerance, 2)} mm) and their faces do not share one flat normal, so its axis is not defined.`,
            "Pick ends whose centres are apart, or two flat faces facing each other.",
          ),
        )
      axis = first
    }
    const shear = across(axis)
    const centre = scale([from[0] + to[0], from[1] + to[1], from[2] + to[2]], 0.5)
    return Result.succeed({
      kind: "spring",
      from: a.map((f) => f.id),
      to: b.map((f) => f.id),
      centre,
      axes: [axis, shear, cross(axis, shear)],
      stiffness: {
        axial: c.axial.value,
        shear: c.shear?.value ?? 0,
        bending: c.bending?.value ?? 0,
        torsion: c.torsion?.value ?? 0,
      },
    })
  },
}
