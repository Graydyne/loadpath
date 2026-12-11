import { num } from "./cards.ts"
import {
  ABSOLUTE_ZERO,
  type HeatBoundary,
  type NodalHeat,
  STEFAN_BOLTZMANN,
  type TimeProfile,
  heatKindOf,
} from "./thermals/kinds.ts"
import type { SolverMesh } from "./types.ts"

/*
 * The heat step's boundaries, from the request to the deck (docs/specs/study-types/04 §6). Heat
 * into faces or the body is turned into consistent nodal heat by Loadpath itself and written as
 * `*CFLUX`, as structural loads become `*CLOAD` (loads.ts), so the heat applied is known exactly;
 * convection and radiation are `*FILM` and `*RADIATE` on the faces, a fixed temperature is
 * `*BOUNDARY` on degree of freedom 11. Units: mm, s, mW, °C (heat flux mW/mm², film coefficient
 * mW/(mm²·K)).
 */

export {
  ABSOLUTE_ZERO,
  STEFAN_BOLTZMANN,
  type HeatBoundary,
  type HeatBoundaryKind,
  type NodalHeat,
  type TimeProfile,
} from "./thermals/kinds.ts"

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
    const holds = heatKindOf(b).holds(b)
    if (holds === null) return
    const mine: number[] = []
    for (const node of holds.nodes) {
      if (held.has(node)) continue
      held.set(node, { value: holds.value, boundary: i })
      mine.push(node)
    }
    owned.push(mine)
  })
  return { nodalHeat: boundaries.map((b) => heatKindOf(b).nodalHeat(mesh, b)), owned, held }
}

/** The node set of temperature boundary `k` (from 0): its printed heat. */
export const temperatureSetName = (k: number): string => `NT${k + 1}`
/** The amplitude of boundary `i` (from 0). */
const amplitudeName = (i: number): string => `A${i + 1}`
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
 absolute zero and σ for radiation, each varying boundary's amplitude, and the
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
    const holds = heatKindOf(b).holds(b)
    if (holds === null) return
    const set = compiled.owned[k] ?? []
    const name = temperatureSetName(k)
    k += 1
    if (set.length === 0) return
    // With a profile the amplitude's values are the temperatures, so the card's value is 1.
    const value = amplitude(i) === "" ? holds.value : 1
    out.push(`*BOUNDARY${amplitude(i)}`, `${name}, 11, 11, ${num(value)}`)
  })
  boundaries.forEach((b, i) => {
    const heat = compiled.nodalHeat[i]
    if (heat === undefined || heat.size === 0) return
    out.push(`*CFLUX${amplitude(i)}`)
    for (const [node, q] of [...heat.entries()].toSorted((x, y) => x[0] - y[0]))
      if (q !== 0) out.push(`${node + 1}, 11, ${num(q)}`)
  })
  // Each face card once, its lines from every boundary that writes it (`*FILM`, then `*RADIATE`).
  const cards = new Map<string, string[]>()
  for (const b of boundaries) {
    const card = heatKindOf(b).faceCard(b)
    if (card === null) continue
    const lines = cards.get(card.card) ?? []
    for (const line of card.lines) lines.push(line)
    cards.set(card.card, lines)
  }
  for (const [card, lines] of [...cards.entries()].toSorted((x, y) => x[0].localeCompare(y[0]))) {
    out.push(card)
    for (const line of lines) out.push(line)
  }
}
