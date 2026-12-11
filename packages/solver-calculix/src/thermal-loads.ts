import { num } from "./cards.ts"
import { faceArea, faceNodes, forEachFacePoint } from "./faces.ts"
import { forEachVolumePoint } from "./loads.ts"
import type { ElementFace, SolverMesh } from "./types.ts"

/*
 * The heat step's boundaries, from the request to the deck (docs/specs/study-types/04 §6). Heat
 * into faces or the body is turned into consistent nodal heat by Loadpath itself and written as
 * `*CFLUX`, as structural loads become `*CLOAD` (loads.ts), so the heat applied is known exactly;
 * convection and radiation are `*FILM` and `*RADIATE` on the faces, a fixed temperature is
 * `*BOUNDARY` on degree of freedom 11. Units: mm, s, mW, °C (heat flux mW/mm², film coefficient
 * mW/(mm²·K)).
 */

/**
 * How a value changes over a transient run: [time s, value] pairs, linear between them and held
 * after the last (`*AMPLITUDE`). For a fixed temperature the values are temperatures (°C); for
 * heat they multiply the heat. A steady step ignores it.
 */
export type TimeProfile = readonly [readonly [number, number], ...(readonly [number, number])[]]

export type HeatBoundary =
  /** These nodes held at `value` °C, or at the profile's temperatures over time. */
  | {
      readonly kind: "temperature"
      readonly nodes: readonly number[]
      readonly value: number
      readonly profile?: TimeProfile
    }
  /** Convection to `ambient` °C with film coefficient `h`, mW/(mm²·K). */
  | {
      readonly kind: "convection"
      readonly faces: readonly ElementFace[]
      readonly h: number
      readonly ambient: number
    }
  /** Heat flux into the faces, mW/mm² (negative: out). */
  | {
      readonly kind: "flux"
      readonly faces: readonly ElementFace[]
      readonly value: number
      readonly profile?: TimeProfile
    }
  /** A total heat power into the faces, spread by area, mW. */
  | {
      readonly kind: "facePower"
      readonly faces: readonly ElementFace[]
      readonly total: number
      readonly profile?: TimeProfile
    }
  /** A total heat power generated evenly in the whole part, mW. */
  | { readonly kind: "bodyPower"; readonly total: number; readonly profile?: TimeProfile }
  /** Radiation from the faces to surroundings at `ambient` °C (absolute temperature in the law). */
  | {
      readonly kind: "radiation"
      readonly faces: readonly ElementFace[]
      readonly emissivity: number
      readonly ambient: number
    }

export type HeatBoundaryKind = HeatBoundary["kind"]

/** Stefan–Boltzmann constant in mW/(mm²·K⁴): 5.670374419e-8 W/(m²·K⁴) (CODATA 2018). */
export const STEFAN_BOLTZMANN = 5.670374419e-11
/** 0 K in °C: radiation uses absolute temperature whatever unit the person wrote. */
export const ABSOLUTE_ZERO = -273.15

/** Nodal heat, node index → mW. */
export type NodalHeat = Map<number, number>

const add = (heat: NodalHeat, node: number, q: number): void => {
  heat.set(node, (heat.get(node) ?? 0) + q)
}

/** Consistent nodal heat ∫ N_i q dA of a uniform flux `q` (mW/mm²) over the faces. */
const faceHeat = (mesh: SolverMesh, faces: readonly ElementFace[], q: number): NodalHeat => {
  const heat: NodalHeat = new Map()
  forEachFacePoint(mesh, faces, (nodes, p) => {
    nodes.forEach((node, k) => add(heat, node, q * (p.n[k] ?? 0) * p.dA))
  })
  return heat
}

/** The mesh's volume, mm³, with the same rule as the body heat. */
export const meshVolume = (mesh: SolverMesh): number => {
  let volume = 0
  forEachVolumePoint(mesh, (_e, _ids, _n, dV) => (volume += dV))
  return volume
}

/** Consistent nodal heat ∫ N_i q dV of a uniform volumetric heat `q` (mW/mm³). */
const bodyHeat = (mesh: SolverMesh, q: number): NodalHeat => {
  const heat: NodalHeat = new Map()
  forEachVolumePoint(mesh, (_e, ids, n, dV) => {
    ids.forEach((node, k) => add(heat, node, q * (n[k] ?? 0) * dV))
  })
  return heat
}

/** One boundary's nodal heat (heat kinds only; empty for the others). */
const nodalHeatOf = (mesh: SolverMesh, b: HeatBoundary): NodalHeat => {
  switch (b.kind) {
    case "flux":
      return faceHeat(mesh, b.faces, b.value)
    case "facePower":
      return faceHeat(mesh, b.faces, b.total / faceArea(mesh, b.faces))
    case "bodyPower":
      return bodyHeat(mesh, b.total / meshVolume(mesh))
    case "temperature":
    case "convection":
    case "radiation":
      return new Map()
  }
}

/** The profile a boundary carries, if any (only the kinds that can vary over time have one). */
export const profileOf = (b: HeatBoundary): TimeProfile | undefined =>
  "profile" in b ? b.profile : undefined

/** What the deck writes for the boundaries, plus what the heat accounting needs. */
export interface CompiledHeat {
  /** Per boundary (request order): its nodal heat, mW; empty for non-heat kinds. */
  readonly nodalHeat: readonly NodalHeat[]
  /**
   * Per temperature boundary (request order), the nodes it holds that no earlier one holds: its
   * node set for the printed heat (a node held twice counts for the first).
   */
  readonly owned: readonly (readonly number[])[]
  /** Every held node, its temperature °C and the boundary index that holds it. */
  readonly held: ReadonlyMap<number, { readonly value: number; readonly boundary: number }>
}

export const compileHeat = (
  mesh: SolverMesh,
  boundaries: readonly HeatBoundary[],
): CompiledHeat => {
  const held = new Map<number, { value: number; boundary: number }>()
  const owned: number[][] = []
  boundaries.forEach((b, i) => {
    if (b.kind !== "temperature") return
    const mine: number[] = []
    for (const node of b.nodes) {
      if (held.has(node)) continue
      held.set(node, { value: b.value, boundary: i })
      mine.push(node)
    }
    owned.push(mine)
  })
  return { nodalHeat: boundaries.map((b) => nodalHeatOf(mesh, b)), owned, held }
}

/** The node set of temperature boundary `k` (from 0): its printed heat. */
export const temperatureSetName = (k: number): string => `NT${k + 1}`
/** The amplitude of boundary `i` (from 0). */
export const amplitudeName = (i: number): string => `A${i + 1}`
/** Every node on a convection or radiation face: their temperatures are printed each increment. */
export const SURFACE_SET = "NSURF"

/** Nodes of the convection and radiation faces, sorted. */
export const surfaceNodes = (mesh: SolverMesh, boundaries: readonly HeatBoundary[]): number[] => {
  const nodes = new Set<number>()
  for (const b of boundaries) {
    if (b.kind !== "convection" && b.kind !== "radiation") continue
    for (const face of b.faces) for (const node of faceNodes(mesh, face)) nodes.add(node)
  }
  return [...nodes].toSorted((a, b) => a - b)
}

const writeIds = (out: string[], ids: readonly number[]): void => {
  for (let i = 0; i < ids.length; i += 10)
    out.push(
      ids
        .slice(i, i + 10)
        .map((id) => `${id + 1},`)
        .join(" "),
    )
}

/**
 * The model cards a heat step needs before `*STEP`: the temperature node sets, the surface set
 * (transient), absolute zero and σ for radiation, each varying boundary's amplitude, and the
 * starting temperature.
 */
export const writeHeatModel = (
  out: string[],
  input: {
    readonly mesh: SolverMesh
    readonly boundaries: readonly HeatBoundary[]
    readonly compiled: CompiledHeat
    readonly initial: number
    /** Transient: write the amplitudes and the surface set. */
    readonly transient: boolean
  },
): void => {
  input.compiled.owned.forEach((nodes, k) => {
    if (nodes.length === 0) return
    out.push(`*NSET, NSET=${temperatureSetName(k)}`)
    writeIds(out, nodes)
  })
  if (input.transient) {
    const surface = surfaceNodes(input.mesh, input.boundaries)
    if (surface.length > 0) {
      out.push(`*NSET, NSET=${SURFACE_SET}`)
      writeIds(out, surface)
    }
    input.boundaries.forEach((b, i) => {
      const profile = profileOf(b)
      if (profile === undefined) return
      out.push(`*AMPLITUDE, NAME=${amplitudeName(i)}, TIME=TOTAL TIME`)
      for (const [t, v] of profile) out.push(`${num(t)}, ${num(v)}`)
    })
  }
  out.push(
    `*PHYSICAL CONSTANTS, ABSOLUTE ZERO=${num(ABSOLUTE_ZERO)}, STEFAN BOLTZMANN=${num(STEFAN_BOLTZMANN)}`,
  )
  out.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", `NALL, ${num(input.initial)}`)
}

/** The boundary cards inside the heat step. */
export const writeHeatBoundaries = (
  out: string[],
  input: {
    readonly boundaries: readonly HeatBoundary[]
    readonly compiled: CompiledHeat
    /** Transient: a boundary with a profile writes its amplitude. */
    readonly transient: boolean
  },
): void => {
  const { boundaries, compiled, transient } = input
  const amplitude = (i: number) => {
    const b = boundaries[i]
    return transient && b !== undefined && profileOf(b) !== undefined
      ? `, AMPLITUDE=${amplitudeName(i)}`
      : ""
  }
  let k = 0
  boundaries.forEach((b, i) => {
    if (b.kind !== "temperature") return
    const set = compiled.owned[k] ?? []
    const name = temperatureSetName(k)
    k += 1
    if (set.length === 0) return
    // With a profile the amplitude's values are the temperatures, so the card's value is 1.
    const value = amplitude(i) === "" ? b.value : 1
    out.push(`*BOUNDARY${amplitude(i)}`, `${name}, 11, 11, ${num(value)}`)
  })
  boundaries.forEach((b, i) => {
    const heat = compiled.nodalHeat[i]
    if (heat === undefined || heat.size === 0) return
    out.push(`*CFLUX${amplitude(i)}`)
    for (const [node, q] of [...heat.entries()].toSorted((x, y) => x[0] - y[0]))
      if (q !== 0) out.push(`${node + 1}, 11, ${num(q)}`)
  })
  const films = boundaries.flatMap((b) => (b.kind === "convection" ? [b] : []))
  if (films.length > 0) {
    out.push("*FILM")
    for (const f of films)
      for (const [element, face] of f.faces)
        out.push(`${element + 1}, F${face}, ${num(f.ambient)}, ${num(f.h)}`)
  }
  const rays = boundaries.flatMap((b) => (b.kind === "radiation" ? [b] : []))
  if (rays.length > 0) {
    out.push("*RADIATE")
    for (const r of rays)
      for (const [element, face] of r.faces)
        out.push(`${element + 1}, R${face}, ${num(r.ambient)}, ${num(r.emissivity)}`)
  }
}
