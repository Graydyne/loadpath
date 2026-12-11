import {
  type BodyId,
  type BoltSize,
  type FaceId,
  type FaceInfo,
  type LoadpathError,
  type Vec3,
  BEARING_SHARE,
  BOLT_SIZE,
  add,
  cross,
  dot,
  formatNumber,
  loadpathError,
  normalise,
  scale,
  sizesForHole,
  sub,
  vecLength,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { Result } from "effect"
import { bodyWords } from "./body-words"
import type { LoadedGeometry } from "./features"
import { faceName } from "./places"

/*
 * Where a bolt goes (assemblies spec 08): the coaxial holes a `through` selector names, grouped
 * into stacks (one bolt each), each with the planar faces its head and nut bear on. A stack is a run
 * of holes on one axis, in two or more bodies, with no more than a hole's diameter of air between
 * them. Everything here is derived again from the geometry, never stored: a re-import moves it.
 */

/** Holes are one axis when their axes differ by no more than this, rad and mm (spec 08). */
const AXIS_ANGLE = (0.5 * Math.PI) / 180
const AXIS_OFFSET = 0.05
/** A hole within this of another's axis, but past the limits above, was meant to line up. */
const NEAR_ANGLE = (5 * Math.PI) / 180

/** A face the head or nut bears on: an annulus round the hole on a flat outer face. */
export interface Bearing {
  readonly face: FaceId
  /** On the axis, in the face's plane. */
  readonly centre: Vec3
  /** The face's outward normal. */
  readonly normal: Vec3
  /** The hole's radius, mm. */
  readonly inner: number
  /** BEARING_SHARE × the width across flats, mm. */
  readonly outer: number
}

export interface BoltStack {
  /** Every hole face of the stack. */
  readonly holes: readonly FaceId[]
  /** The bodies it passes through, head side first. */
  readonly bodies: readonly BodyId[]
  /** Unit, from the head to the nut. */
  readonly axis: Vec3
  readonly head: Bearing
  readonly nut: Bearing
  /** Head to nut, mm. */
  readonly grip: number
  /** The smallest hole's diameter, mm. */
  readonly hole: number
  /** Each body it clamps, head side first, and how thick it is along the axis, mm. */
  readonly layers: readonly { readonly body: BodyId; readonly thickness: number }[]
}

interface Bore {
  readonly face: FaceInfo & { readonly kind: "cylinder" }
  readonly body: BodyId
  /** Along the stack's axis, mm. */
  readonly from: number
  readonly to: number
}

const isBore = (f: FaceInfo): f is FaceInfo & { readonly kind: "cylinder" } =>
  f.kind === "cylinder" && f.concave

const unitAxis = (f: FaceInfo & { readonly kind: "cylinder" }): Vec3 =>
  normalise(f.axis.direction) ?? [0, 0, 1]

const offAxis = (p: Vec3, origin: Vec3, axis: Vec3): number =>
  vecLength(cross(sub(p, origin), axis))

const angleBetween = (a: Vec3, b: Vec3): number => Math.acos(Math.min(1, Math.abs(dot(a, b))))

/**
 * The two ends of a bore along `axis` through `origin`: where the flat faces square to the axis
 * that it meets lie (exact whatever way the bore points), else from its box (exact for a bore along
 * a global axis only, so a skew bolt's head would miss its face).
 */
const span = (
  geometry: LoadedGeometry,
  f: FaceInfo & { readonly kind: "cylinder" },
  origin: Vec3,
  axis: Vec3,
): readonly [number, number] => {
  const ends = f.adjacent
    .map((id) => geometry.faces.get(id))
    .filter(
      (g): g is FaceInfo & { readonly kind: "plane" } =>
        g !== undefined &&
        g.kind === "plane" &&
        Math.abs(dot(g.normal, axis)) > Math.cos(AXIS_ANGLE),
    )
    .map((g) => dot(sub(g.centroid, origin), axis))
  if (ends.length >= 2) return [Math.min(...ends), Math.max(...ends)]
  const { min, max } = f.bbox
  const corners: Vec3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [
    k & 1 ? max[0] : min[0],
    k & 2 ? max[1] : min[1],
    k & 4 ? max[2] : min[2],
  ])
  const along = corners.map((c) => dot(sub(c, origin), axis))
  // The box also spans the radius across the axis; take that out on a skew bore.
  const slack = f.radius * Math.sqrt(Math.max(0, 1 - Math.max(...axis.map((a) => a * a))))
  return [Math.min(...along) + slack, Math.max(...along) - slack]
}

const bodyOf = (geometry: LoadedGeometry, face: FaceId): BodyId | null =>
  geometry.index.bodies.find((b) => b.faces.includes(face))?.id ?? null

/** The flat face round the bore's end at `at` facing `outward`: what a head or nut bears on. */
const bearingFace = (
  geometry: LoadedGeometry,
  bore: Bore,
  at: number,
  origin: Vec3,
  axis: Vec3,
  outward: Vec3,
): FaceInfo | null => {
  const tolerance = Math.max(1e-3, 1e-5 * geometry.diagonal)
  const centre = add(origin, scale(axis, at))
  return (
    bore.face.adjacent
      .map((id) => geometry.faces.get(id))
      .find(
        (f): f is FaceInfo =>
          f !== undefined &&
          f.kind === "plane" &&
          dot(f.normal, outward) > Math.cos(AXIS_ANGLE) &&
          Math.abs(dot(sub(f.centroid, centre), f.normal)) <= tolerance,
      ) ?? null
  )
}

const mm = (v: number) => `${formatNumber(v, 3)} mm`

const invalid = (message: string, fix: string): LoadpathError =>
  loadpathError("InvalidCommand", message, fix)

/** The stacks a `through` target's faces name; each a bolt. */
export const boltStacks = (
  geometry: LoadedGeometry,
  faces: readonly FaceId[],
  what: string,
): Result.Result<readonly BoltStack[], LoadpathError> => {
  const picked = faces.map((id) => geometry.faces.get(id))
  const notBores = picked.filter((f) => f === undefined || !isBore(f))
  if (notBores.length > 0 || picked.length === 0)
    return Result.fail(
      invalid(
        `A bolt goes through holes, and ${what} ${notBores.length === picked.length ? "is not a hole" : "is not only holes"}.`,
        'Name the holes, e.g. through: "hole3", or a pattern of holes such as "bolts1".',
      ),
    )
  const bores = picked.filter(
    (f): f is FaceInfo & { readonly kind: "cylinder" } => f !== undefined && isBore(f),
  )
  const every = geometry.index.faces.filter(isBore)
  // One line per group of picked bores on one axis.
  const lines: { origin: Vec3; axis: Vec3; seeds: FaceId[] }[] = []
  for (const f of bores) {
    const axis = unitAxis(f)
    const line = lines.find(
      (l) =>
        angleBetween(l.axis, axis) <= AXIS_ANGLE &&
        offAxis(f.axis.origin, l.origin, l.axis) <= AXIS_OFFSET,
    )
    if (line === undefined) lines.push({ origin: f.axis.origin, axis, seeds: [f.id] })
    else line.seeds.push(f.id)
  }
  const stacks: BoltStack[] = []
  for (const line of lines) {
    // Every bore on the line, in order along it, then the run of them round the picked ones.
    const on: Bore[] = every
      .filter(
        (f) =>
          angleBetween(line.axis, unitAxis(f)) <= AXIS_ANGLE &&
          offAxis(f.axis.origin, line.origin, line.axis) <= AXIS_OFFSET,
      )
      .flatMap((f) => {
        const body = bodyOf(geometry, f.id)
        const [from, to] = span(geometry, f, line.origin, line.axis)
        return body === null ? [] : [{ face: f, body, from, to }]
      })
      .toSorted((a, b) => a.from - b.from)
    const runs: Bore[][] = []
    for (const b of on) {
      const last = runs.at(-1)
      const end = last === undefined ? -Infinity : Math.max(...last.map((x) => x.to))
      if (
        last !== undefined &&
        b.from - end <= 2 * Math.min(b.face.radius, ...last.map((x) => x.face.radius))
      )
        last.push(b)
      else runs.push([b])
    }
    for (const run of runs.filter((r) => r.some((b) => line.seeds.includes(b.face.id)))) {
      const result = stackOf(geometry, run, line.origin, line.axis)
      if (Result.isFailure(result)) return Result.fail(result.failure)
      stacks.push(result.success)
    }
  }
  return Result.succeed(stacks)
}

const stackOf = (
  geometry: LoadedGeometry,
  run: readonly Bore[],
  origin: Vec3,
  axis: Vec3,
): Result.Result<BoltStack, LoadpathError> => {
  const bodies = [...new Set(run.map((b) => b.body))]
  const [first] = run
  const last = run.at(-1)
  if (first === undefined || last === undefined) throw new Error("a run has a bore")
  if (bodies.length < 2) {
    const near = geometry.index.faces
      .filter(isBore)
      .filter((f) => bodyOf(geometry, f.id) !== first.body)
      .map((f) => ({
        f,
        off: offAxis(f.axis.origin, origin, axis),
        angle: angleBetween(axis, unitAxis(f)),
      }))
      .filter((n) => n.off <= Math.max(first.face.radius, 1) && n.angle <= NEAR_ANGLE)
      .toSorted((a, b) => a.off - b.off)[0]
    const owner = bodyWords(geometry, first.body)
    if (near !== undefined) {
      const other = bodyOf(geometry, near.f.id)
      return Result.fail(
        loadpathError(
          "HolesNotCoaxial",
          `The hole in ${owner} and the hole in ${other === null ? "the other part" : bodyWords(geometry, other)} do not line up: their axes are ${mm(near.off)} and ${formatNumber((near.angle * 180) / Math.PI, 2)}° apart (a bolt allows ${mm(AXIS_OFFSET)} and 0.5°).`,
          "Line the holes up in the CAD, then import it again.",
        ),
      )
    }
    return Result.fail(
      invalid(
        `${faceName(geometry.places, first.face.id)} goes through ${owner} only; a bolt joins two or more parts through holes that line up.`,
        "Pick a hole that lines up with a hole in another part.",
      ),
    )
  }
  const start = Math.min(...run.map((b) => b.from))
  const end = Math.max(...run.map((b) => b.to))
  const minus = scale(axis, -1)
  const firstBore = run.find((b) => b.from <= start + 1e-6) ?? first
  const lastBore = run.findLast((b) => b.to >= end - 1e-6) ?? last
  const headFace = bearingFace(geometry, firstBore, start, origin, axis, minus)
  const nutFace = bearingFace(geometry, lastBore, end, origin, axis, axis)
  if (headFace === null || nutFace === null)
    return Result.fail(
      invalid(
        `The holes through ${listWords(bodies.map((b) => bodyWords(geometry, b)))} do not end on a flat face square to their axis at ${headFace === null ? "one end" : "the other end"}, so there is nothing for a head or nut to bear on.`,
        "Bolt through holes that end on flat faces (a counterbore or a spot face counts when it is flat).",
      ),
    )
  const bearing = (face: FaceInfo, at: number, bore: Bore): Bearing => ({
    face: face.id,
    centre: add(origin, scale(axis, at)),
    normal: face.kind === "plane" ? face.normal : axis,
    inner: bore.face.radius,
    outer: 0,
  })
  return Result.succeed({
    holes: run.map((b) => b.face.id),
    bodies,
    axis,
    head: bearing(headFace, start, firstBore),
    nut: bearing(nutFace, end, lastBore),
    grip: end - start,
    hole: 2 * Math.min(...run.map((b) => b.face.radius)),
    layers: bodies.map((body) => {
      const own = run.filter((b) => b.body === body)
      return {
        body,
        thickness: Math.max(...own.map((b) => b.to)) - Math.min(...own.map((b) => b.from)),
      }
    }),
  })
}

/** The stack's bearing annuli for bolts of `size`: out to BEARING_SHARE × the width across flats. */
export const sized = (stack: BoltStack, size: BoltSize): BoltStack => {
  const outer = BEARING_SHARE * BOLT_SIZE[size].acrossFlats
  return { ...stack, head: { ...stack.head, outer }, nut: { ...stack.nut, outer } }
}

/** Why `size` does not fit `stack`'s holes; null when it does. */
export const sizeMisfit = (stack: BoltStack, size: BoltSize): LoadpathError | null => {
  const { d, clearance } = BOLT_SIZE[size]
  const [largest] = sizesForHole(stack.hole)
  if (d >= stack.hole)
    return invalid(
      `An ${size} bolt (${mm(d)}) does not go through the ${mm(stack.hole)} hole.`,
      `Pick a smaller size${largest === undefined ? "" : `, such as ${largest}`}.`,
    )
  if (stack.hole > clearance.coarse + 1e-6) {
    const fits = sizesForHole(stack.hole)[0]
    return invalid(
      `The ${mm(stack.hole)} hole is larger than the coarse clearance hole for ${size} (${mm(clearance.coarse)}, ISO 273): its head would need a washer, which Loadpath does not model yet.`,
      fits === undefined
        ? "Make the holes a clearance size for the bolt."
        : `Pick ${fits}, the size this hole clears.`,
    )
  }
  return null
}
