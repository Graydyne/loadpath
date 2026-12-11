import {
  add,
  BOLT_GRADE,
  BOLT_SIZE,
  type ConnectorRow,
  convert,
  cross,
  dot,
  type FaceId,
  formatCount,
  formatNumber,
  formatPercent,
  type LoadpathError,
  loadpathError,
  type ResultSummary,
  scale,
  stressDiameter,
  sub,
  type Vec3,
  vecLength,
} from "@loadpath/contracts"
import type { PatchImprint, PatchRegion, VolumeMesh } from "@loadpath/mesher-gmsh"
import type { Connector, ConnectorForces } from "@loadpath/solver-calculix"
import {
  type Bearing,
  type BoltStack,
  type LoadedGeometry,
  type PlannedConnector,
  type Study,
  boltNames,
  connectorPlans,
  stackWords,
} from "@loadpath/study"
import { Result } from "effect"
import type { ConnectorBoundary } from "../singularity.ts"

/*
 * Connectors from the study to the solve and back (assemblies specs 07 and 08): each spring, rigid
 * link and bolt becomes solver connectors on the mesh's nodes, and what they passed comes back as
 * one summary row per connector, with the `connectors` check that each passes as much as it
 * takes. One function per kind of mapping, so the contact lane's functions in request.ts stay
 * apart (docs/specs/assemblies/README.md, lanes table).
 */

type Check = ResultSummary["quality"]["checks"][number]

/** What a row needs to be read back: the solver connector it came from and its item. */
export interface ConnectorSource {
  readonly planned: PlannedConnector
  /** Its row name: "Spring-1", "Bolts, 2 of 4". */
  readonly name: string
  /** Where it is in words, for a bolt's row. */
  readonly where: string
  readonly connector: Connector
  /** mm: how far its faces reach from its centre (a bolt's grip), the arm its moments are judged on. */
  readonly size: number
  /** A bolt's hole stack: the bodies it clamps and how thick each is; null for the other kinds. */
  readonly stack: BoltStack | null
}

/** The key of a bearing annulus's patch in the mesh (request.ts meshes every patch once). */
const bearingKey = (b: Bearing): string =>
  JSON.stringify([b.face, b.centre, "annulus", b.inner, b.outer])

const bearingPatch = (b: Bearing): PatchImprint => {
  const n = b.normal
  // Any unit vector in the face's plane.
  const helper: Vec3 = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]
  const u = scale(sub(helper, scale(n, dot(helper, n))), 1)
  const length = vecLength(u)
  const uu = scale(u, 1 / length)
  return {
    key: bearingKey(b),
    face: b.face,
    center: b.centre,
    u: uu,
    v: cross(n, uu),
    normal: n,
    shape: { kind: "annulus", inner: b.inner, outer: b.outer },
  }
}

/** The study's active connectors, planned; none when one cannot run (the run then says why). */
const plannedOf = (study: Study, geometry: LoadedGeometry): readonly PlannedConnector[] => {
  const planned = connectorPlans(study, geometry)
  return Result.isSuccess(planned) ? planned.success : []
}

/** The bearing annuli every bolt's head and nut need imprinted, each once. */
export const connectorPatches = (study: Study, geometry: LoadedGeometry): readonly PatchImprint[] =>
  plannedOf(study, geometry).flatMap(({ plan }) =>
    plan.kind === "bolt"
      ? plan.stacks.flatMap((s) => [bearingPatch(s.head), bearingPatch(s.nut)])
      : [],
  )

/** The faces the study's connectors hold rigid, as singularity boundaries. */
export const connectorBoundaries = (
  study: Study,
  geometry: LoadedGeometry,
): readonly ConnectorBoundary[] =>
  plannedOf(study, geometry).flatMap(({ plan, name }): ConnectorBoundary[] => {
    switch (plan.kind) {
      case "spring":
        return [...plan.from, ...plan.to].map((face) => ({
          face,
          edge: `the edge of the faces ${name} holds rigid`,
          ring: null,
        }))
      case "rigid":
        return plan.groups.flat().map((face) => ({
          face,
          edge: `the edge of the faces ${name} holds rigid`,
          ring: null,
        }))
      case "bolt": {
        const names = boltNames(name, plan.stacks.length)
        return plan.stacks.flatMap((s, k) =>
          (
            [
              [s.head, "head"],
              [s.nut, "nut"],
            ] as const
          ).map(([b, part]) => ({
            face: b.face,
            edge: `the edge of ${names[k] ?? name}'s ${part}`,
            ring: { centre: b.centre, normal: b.normal, inner: b.inner, outer: b.outer },
          })),
        )
      }
    }
  })

const missing = (what: string): LoadpathError =>
  loadpathError(
    "MeshFaceMissing",
    `The mesh has no nodes on ${what}, so the connector there cannot be applied.`,
    "Run again: the part changed after it was meshed.",
  )

const nodesOf = (mesh: VolumeMesh, faces: readonly FaceId[]): readonly number[] => [
  ...new Set(faces.flatMap((f) => mesh.faceNodeSets[f] ?? [])),
]

/** How far the nodes reach from `centre`, mm. */
const reach = (mesh: VolumeMesh, nodes: readonly number[], centre: Vec3): number =>
  Math.max(
    0,
    ...nodes.map((n) =>
      vecLength(
        sub(
          [mesh.nodes[3 * n] ?? 0, mesh.nodes[3 * n + 1] ?? 0, mesh.nodes[3 * n + 2] ?? 0],
          centre,
        ),
      ),
    ),
  )

/** A spring's or a rigid link's solver connector: spiders on the faces' nodes. */
const facesConnector = (
  p: PlannedConnector,
  mesh: VolumeMesh,
): Result.Result<ConnectorSource[], LoadpathError> => {
  const { plan } = p
  const end = (faces: readonly FaceId[]) => ({ nodes: nodesOf(mesh, faces) })
  if (plan.kind === "spring") {
    const from = end(plan.from)
    const to = end(plan.to)
    if (from.nodes.length === 0 || to.nodes.length === 0)
      return Result.fail(missing(`${p.name}'s faces`))
    return Result.succeed([
      {
        planned: p,
        name: p.name,
        where: "",
        stack: null,
        size: reach(mesh, [...from.nodes, ...to.nodes], plan.centre),
        connector: {
          kind: "spring",
          from,
          to,
          centre: plan.centre,
          axes: plan.axes,
          stiffness: plan.stiffness,
        },
      },
    ])
  }
  if (plan.kind === "rigid") {
    const [first, ...rest] = plan.groups.map(end)
    if (first === undefined || [first, ...rest].some((g) => g.nodes.length === 0))
      return Result.fail(missing(`${p.name}'s faces`))
    return Result.succeed([
      {
        planned: p,
        name: p.name,
        where: "",
        stack: null,
        size: reach(
          mesh,
          [first, ...rest].flatMap((g) => g.nodes),
          plan.centre,
        ),
        connector: { kind: "rigid", groups: [first, ...rest], centre: plan.centre },
      },
    ])
  }
  return Result.succeed([])
}

/** A bolt item's solver connectors: one per stack, on its bearing annuli's nodes. */
const boltConnectors = (
  p: PlannedConnector,
  geometry: LoadedGeometry,
  patches: Readonly<Record<string, PatchRegion>>,
): Result.Result<ConnectorSource[], LoadpathError> => {
  const { plan } = p
  if (plan.kind !== "bolt") return Result.succeed([])
  const names = boltNames(p.name, plan.stacks.length)
  const { d } = BOLT_SIZE[plan.size]
  const strength = BOLT_GRADE[plan.grade].at(d)
  const { command } = p.item
  const preload = command.kind === "bolt" ? (command.preload?.value ?? null) : null
  const out: ConnectorSource[] = []
  for (const [k, stack] of plan.stacks.entries()) {
    const head = patches[bearingKey(stack.head)]
    const nut = patches[bearingKey(stack.nut)]
    if (head === undefined || nut === undefined)
      return Result.fail(missing(`the faces ${p.name}'s head and nut bear on`))
    out.push({
      planned: p,
      name: names[k] ?? p.name,
      where: stackWords(geometry, stack),
      size: stack.grip,
      stack,
      connector: {
        kind: "bolt",
        head: { nodes: head.nodes },
        nut: { nodes: nut.nodes },
        headAt: stack.head.centre,
        nutAt: stack.nut.centre,
        diameter: d,
        material: { E: strength.E, nu: strength.nu },
        preload,
      },
    })
  }
  return Result.succeed(out)
}

/** Every active connector of the study as solver connectors, with what reads them back. */
export const connectorRequest = (
  study: Study,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
  patches: Readonly<Record<string, PatchRegion>>,
): Result.Result<readonly ConnectorSource[], LoadpathError> => {
  const planned = connectorPlans(study, geometry)
  if (Result.isFailure(planned)) return Result.fail(planned.failure)
  const out: ConnectorSource[] = []
  for (const p of planned.success) {
    const mapped =
      p.plan.kind === "bolt" ? boltConnectors(p, geometry, patches) : facesConnector(p, mesh)
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    for (const source of mapped.success) out.push(source)
  }
  return Result.succeed(out)
}

/** The nodes of every connector's spiders: joints where body balance reads internal forces. */
export const spiderNodes = (sources: readonly ConnectorSource[]): ReadonlySet<number> =>
  new Set(
    sources.flatMap(({ connector: c }) =>
      c.kind === "spring"
        ? [...c.from.nodes, ...c.to.nodes]
        : c.kind === "rigid"
          ? c.groups.flatMap((g) => g.nodes)
          : [...c.head.nodes, ...c.nut.nodes],
    ),
  )

const ZERO: Vec3 = [0, 0, 0]
const perp = (v: Vec3, a: Vec3): Vec3 => sub(v, scale(a, dot(v, a)))
const unitOf = (v: Vec3): Vec3 => scale(v, 1 / Math.max(vecLength(v), 1e-300))

/** One summary row from a connector's source and what it passed. */
const rowOf = (source: ConnectorSource, forces: ConnectorForces): ConnectorRow => {
  const { connector: c, planned } = source
  const base = { itemId: planned.item.id, kind: planned.item.command.kind, name: source.name }
  const last = forces.ends.at(-1) ?? { force: ZERO, moment: ZERO }
  if (c.kind === "spring") {
    const [a] = c.axes
    const stretch = dot(forces.relative?.u ?? ZERO, a)
    return {
      ...base,
      at: c.centre,
      force: last.force,
      moment: last.moment,
      axial: -dot(last.force, a),
      shear: vecLength(perp(last.force, a)),
      bending: vecLength(perp(last.moment, a)),
      torsion: dot(last.moment, a),
      stretch,
      safetyFactor: null,
    }
  }
  if (c.kind === "rigid")
    return {
      ...base,
      at: c.centre,
      force: last.force,
      moment: last.moment,
      axial: 0,
      shear: vecLength(last.force),
      bending: vecLength(last.moment),
      torsion: 0,
      stretch: null,
      safetyFactor: null,
    }
  const plan = planned.plan
  if (plan.kind !== "bolt") throw new Error("a bolt row comes from a bolt plan")
  const [head = { force: ZERO, moment: ZERO }, nut = { force: ZERO, moment: ZERO }] = forces.ends
  const a = unitOf(sub(c.nutAt, c.headAt))
  const tension = dot(head.force, a)
  // Moments about each end's own point: the bending the shank carries there.
  const atEnd = (end: { force: Vec3; moment: Vec3 }, p: Vec3) =>
    add(end.moment, cross(sub(forces.centre, p), end.force))
  const mHead = atEnd(head, c.headAt)
  const mNut = atEnd(nut, c.nutAt)
  const bending = Math.max(vecLength(perp(mHead, a)), vecLength(perp(mNut, a)))
  const { stressArea } = BOLT_SIZE[plan.size]
  const ds = stressDiameter(plan.size)
  const strength = BOLT_GRADE[plan.grade].at(BOLT_SIZE[plan.size].d)
  const inCompression = tension < 0
  const stress = Math.max(tension, 0) / stressArea + (32 * bending) / (Math.PI * ds ** 3)
  return {
    ...base,
    name: source.name,
    at: c.headAt,
    force: nut.force,
    moment: nut.moment,
    axial: tension,
    shear: vecLength(perp(head.force, a)),
    bending,
    torsion: dot(head.moment, a),
    stretch: forces.relative === null ? null : dot(forces.relative.u, a),
    safetyFactor: inCompression || !(stress > 0) ? null : strength.limit / stress,
    bolt: { size: plan.size, grade: plan.grade, stress, limit: strength.limit, inCompression },
  }
}

export const connectorRows = (
  sources: readonly ConnectorSource[],
  forces: readonly ConnectorForces[],
  /** Per source, a preloaded bolt's preload and the tension it reached (preload.ts). */
  preloads: readonly ({ readonly target: number; readonly reached: number } | null)[] = [],
): readonly ConnectorRow[] =>
  sources.flatMap((s, i) => {
    const f = forces[i]
    if (f === undefined) return []
    const row = rowOf(s, f)
    const preload = preloads[i] ?? null
    return [
      preload === null || row.bolt === undefined ? row : { ...row, bolt: { ...row.bolt, preload } },
    ]
  })

const PASS = 1e-3
const WARN = 1e-2

/** ccx prints a displacement to 7 significant digits: a difference finer than this is noise. */
const PRINTED = 1e-6

/**
 * How far a connector is from passing what it takes: its ends' forces and moments must cancel (a
 * spider, a spring, a shank carry no load of their own), and a spring's ends must carry what its
 * stiffness times its stretch says, to within what the printed motions can tell. Forces are
 * relative to the largest end force or moment over the connector's size, moments to the largest
 * end moment or force times its size, so a connector loaded only in torsion is judged too.
 */
const imbalance = (source: ConnectorSource, f: ConnectorForces): number => {
  const size = Math.max(source.size, 1e-6)
  const maxF = Math.max(...f.ends.map((e) => vecLength(e.force)))
  const maxM = Math.max(...f.ends.map((e) => vecLength(e.moment)))
  const scaleF = Math.max(maxF, maxM / size, 1e-9)
  const scaleM = scaleF * size
  const sumF = f.ends.reduce<Vec3>((s, e) => add(s, e.force), ZERO)
  const sumM = f.ends.reduce<Vec3>((s, e) => add(s, e.moment), ZERO)
  let worst = Math.max(vecLength(sumF) / scaleF, vecLength(sumM) / scaleM)
  const c = source.connector
  if (c.kind === "spring" && f.relative !== null) {
    const { u, theta, sizes } = f.relative
    const k = c.stiffness
    const to = f.ends[1] ?? { force: ZERO, moment: ZERO }
    // Per local direction: the end's share against the spring's, less what printing hides.
    const off = (got: Vec3, moved: Vec3, stiff: readonly number[], fine: number, unit: number) =>
      Math.max(
        ...c.axes.map((e, j) => {
          const kj = stiff[j] ?? 0
          const miss = Math.abs(dot(got, e) + kj * dot(moved, e)) - kj * PRINTED * fine
          return Math.max(0, miss) / unit
        }),
      )
    worst = Math.max(
      worst,
      off(to.force, u, [k.axial, k.shear, k.shear], sizes.u, scaleF),
      off(to.moment, theta, [k.torsion, k.bending, k.bending], sizes.theta, scaleM),
    )
  }
  return worst
}

/** The `connectors` check; null when the study has none. */
export const connectorsCheck = (
  sources: readonly ConnectorSource[],
  forces: readonly ConnectorForces[],
): Check | null => {
  if (sources.length === 0) return null
  const each = sources.map((s, i) => {
    const f = forces[i]
    return { name: s.name, off: f === undefined ? Infinity : imbalance(s, f) }
  })
  const worst = Math.max(...each.map((e) => e.off))
  const status = worst <= PASS ? "pass" : worst <= WARN ? "warn" : "fail"
  const count = formatCount(sources.length)
  if (status === "pass")
    return {
      id: "connectors",
      status,
      message: `${count} connector${sources.length === 1 ? "" : "s"} pass${sources.length === 1 ? "es" : ""} on what ${sources.length === 1 ? "it takes" : "they take"} within ${formatPercent(worst * 100)} (limit 0.1%).`,
      value: worst * 100,
    }
  const off = each
    .filter((e) => e.off > PASS)
    .map(
      (e) =>
        `${e.name} by ${Number.isFinite(e.off) ? formatPercent(e.off * 100) : "an unknown amount"}`,
    )
  return {
    id: "connectors",
    status,
    message: `A connector does not pass on what it takes: ${off.join(", ")} (limit 0.1%). Its forces, and the stresses round its faces, cannot be trusted.`,
    value: worst * 100,
  }
}

/**
 * Verdict notes about the connectors: what the simplified bolt leaves out, a bolt pushed instead of
 * pulled, and one carrying more shear than tension through its head and nut alone.
 */
export const connectorNotes = (rows: readonly ConnectorRow[]): readonly string[] => {
  const bolts = rows.filter((r) => r.bolt !== undefined)
  if (bolts.length === 0) return []
  const notes = [
    "Each bolt is a beam held rigid to the faces its head and nut bear on, and its shank does not touch its hole: stresses in the plates right at a head or nut, thread stresses, fatigue and bearing on the hole are not modelled.",
  ]
  for (const r of bolts) {
    if (r.bolt?.inCompression === true)
      notes.push(
        `${r.name} is pushed, not pulled (${formatNumber(convert("force", -r.axial, "N", "kN"), 3)} kN): the plates carry that in a real joint, so the bolt is not judged.`,
      )
    else if (r.shear > r.axial)
      notes.push(
        `${r.name} carries shear (${formatNumber(convert("force", r.shear, "N", "kN"), 3)} kN) through its head and nut only; a real clearance bolt would slip until its shank bears on the hole${r.bolt?.preload === undefined ? "; a preload with friction between the plates would carry it instead" : ""}.`,
      )
  }
  return notes
}
