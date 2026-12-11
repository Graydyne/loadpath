import { num } from "../cards.ts"
import { faceArea, forEachFacePoint } from "../faces.ts"
import { forEachVolumePoint } from "../loads.ts"
import type { ElementFace, SolverMesh } from "../types.ts"

/*
 * What each heat boundary kind does in the heat step, one entry per kind of the request's own
 * union (as parts/ does for loads and supports): the heat it puts in, the nodes it holds, the
 * heat its faces carry out at a surface temperature, and its face card. Code elsewhere asks this
 * table, never `kind === "…"` (test/no-setup-kind-switch.test.ts).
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
type Of<K extends HeatBoundaryKind> = Extract<HeatBoundary, { readonly kind: K }>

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
const meshVolume = (mesh: SolverMesh): number => {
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

/** Faces that carry heat out at their temperature: their heat flux out at `t` °C, mW/mm². */
export interface Surface {
  readonly faces: readonly ElementFace[]
  readonly out: (t: number) => number
}

export interface HeatKind<K extends HeatBoundaryKind> {
  /** The heat it puts in as consistent nodal heat, mW; empty for a kind that puts in none. */
  readonly nodalHeat: (mesh: SolverMesh, b: Of<K>) => NodalHeat
  /** The nodes it holds at a temperature, °C; null for a kind that holds none. */
  readonly holds: (b: Of<K>) => { readonly nodes: readonly number[]; readonly value: number } | null
  /** Its faces' heat out at their temperature; null for a kind that carries none out by them. */
  readonly surface: (b: Of<K>) => Surface | null
  /** Its face card (`*FILM`, `*RADIATE`) and lines; null for a kind with none. */
  readonly faceCard: (b: Of<K>) => { readonly card: string; readonly lines: string[] } | null
  /** A temperature it pulls the part towards (a held value, an ambient); null for none. */
  readonly sink: (b: Of<K>) => number | null
  /** Whether a time profile scales its heat (true) or gives its temperatures (false). */
  readonly profileScalesHeat: boolean
}

const NONE = () => null
const NO_HEAT = (): NodalHeat => new Map()

const faceLines = (faces: readonly ElementFace[], label: string, a: number, b: number) =>
  faces.map(([element, face]) => `${element + 1}, ${label}${face}, ${num(a)}, ${num(b)}`)

export const HEAT_KIND: { readonly [K in HeatBoundaryKind]: HeatKind<K> } = {
  temperature: {
    nodalHeat: NO_HEAT,
    holds: (b) => ({ nodes: b.nodes, value: b.value }),
    surface: NONE,
    faceCard: NONE,
    sink: (b) => b.value,
    profileScalesHeat: false,
  },
  convection: {
    nodalHeat: NO_HEAT,
    holds: NONE,
    surface: (b) => ({ faces: b.faces, out: (t) => b.h * (t - b.ambient) }),
    faceCard: (b) => ({ card: "*FILM", lines: faceLines(b.faces, "F", b.ambient, b.h) }),
    sink: (b) => b.ambient,
    profileScalesHeat: true,
  },
  flux: {
    nodalHeat: (mesh, b) => faceHeat(mesh, b.faces, b.value),
    holds: NONE,
    surface: NONE,
    faceCard: NONE,
    sink: NONE,
    profileScalesHeat: true,
  },
  facePower: {
    nodalHeat: (mesh, b) => faceHeat(mesh, b.faces, b.total / faceArea(mesh, b.faces)),
    holds: NONE,
    surface: NONE,
    faceCard: NONE,
    sink: NONE,
    profileScalesHeat: true,
  },
  bodyPower: {
    nodalHeat: (mesh, b) => bodyHeat(mesh, b.total / meshVolume(mesh)),
    holds: NONE,
    surface: NONE,
    faceCard: NONE,
    sink: NONE,
    profileScalesHeat: true,
  },
  radiation: {
    nodalHeat: NO_HEAT,
    holds: NONE,
    surface: (b) => {
      const ambient = (b.ambient - ABSOLUTE_ZERO) ** 4
      return {
        faces: b.faces,
        out: (t) => b.emissivity * STEFAN_BOLTZMANN * ((t - ABSOLUTE_ZERO) ** 4 - ambient),
      }
    },
    faceCard: (b) => ({
      card: "*RADIATE",
      lines: faceLines(b.faces, "R", b.ambient, b.emissivity),
    }),
    sink: (b) => b.ambient,
    profileScalesHeat: true,
  },
}

/** The temperature a boundary pulls the part towards, °C; null for one that sets none. */
export const heatSink = (b: HeatBoundary): number | null => heatKindOf(b).sink(b)

/** A boundary's entry, taking that boundary (each entry takes its own kind's). */
export const heatKindOf = <K extends HeatBoundaryKind>(b: Of<K>): HeatKind<K> =>
  HEAT_KIND[b.kind as K]
