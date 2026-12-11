import type { Result } from "effect"
import type { Equation } from "../equations.ts"
import type { NodalForces } from "../faces.ts"
import {
  type ElementFace,
  type Load,
  type SolverMaterials,
  type SolverError,
  type SolverMesh,
  type Support,
  type Vec3,
  solverError,
} from "../types.ts"

/*
 * What each solver load and support kind writes into the deck, one file per kind
 * (parts/loads/<kind>.ts, parts/supports/<kind>.ts), assembled by tables keyed by the request's
 * own unions. deck.ts writes a fixed order of sections and fills them from the parts; it never
 * names a kind (test/no-setup-kind-switch.test.ts). See
 * docs/specs/loads-elements-results/00-prep-kind-registries.md, section 3.8.
 */

/** The constraint rows a support puts on one node: each a unit vector c with c · u = 0. */
interface HeldNode {
  readonly node: number
  readonly rows: readonly Vec3[]
}

/** Appends deck lines; parts write into the one array, never return lines (see static-step.ts). */
export type Cards = (out: string[]) => void

/**
 * One request item's share of the deck. Rows and forces of every part are merged before they
 * are written: two supports on one node are reduced together into one set of `*EQUATION` and
 * `*BOUNDARY` cards, and every part's forces on a node make one `*CLOAD` line per direction.
 */
export interface DeckPart {
  /** Unique per request item ("load-3"); prefixes every set and element name the part makes. */
  readonly id: string
  /** Homogeneous constraints, per node (a support). */
  readonly held?: readonly HeldNode[]
  /** Concentrated forces on mesh nodes, written as `*CLOAD` (surface loads). */
  readonly nodalForces?: NodalForces
  /** A body acceleration, mm/s², written as `*DLOAD` GRAV (summed over every part). */
  readonly acceleration?: Vec3
  /** Linear constraints of its own (a connector's spiders), written with the supports' rows. */
  readonly equations?: readonly Equation[]
  /** Model-data cards after the sets, before the constraints and `*STEP`. */
  readonly model?: Cards
  /** Cards inside the step, after the loads. */
  readonly step?: Cards
  /**
   * A first step before the loads (a bolt's tightening, a press that closes a point contact) and
   * what holds its end state in every step after. Any part with one makes the deck two steps; the
   * loads go in the second (docs/specs/assemblies/05-contact.md §6, 09 §6).
   */
  readonly twoStep?: TwoStep
  /** Output requests inside the step, after the ones the result readers need. */
  readonly output?: Cards
  /** Output requests of the first step of a two-step deck: what its end state is read from. */
  readonly firstOutput?: Cards
}

/**
 * A part's first step and its hold. `hold` is required: a step that tightens a bolt must say how
 * every later step keeps it tight (spec 09 §10's guard, the bug class of a preload lost in step 2).
 */
export interface TwoStep {
  readonly first: Cards
  readonly hold: Cards
}

/** What a check needs to know of the request besides the item. */
export interface CheckContext {
  readonly elementCount: number
  readonly materials: SolverMaterials
}

export type LoadKind = Load["kind"]
type LoadOf<K extends LoadKind> = Extract<Load, { readonly kind: K }>
export type SupportKind = Support["kind"]
type SupportOf<K extends SupportKind> = Extract<Support, { readonly kind: K }>

export interface LoadPart<K extends LoadKind> {
  /**
   * Values the request's types cannot rule out (indices into this mesh, finite numbers, a
   * direction that is not zero), checked once before anything is compiled. `index` is the load's
   * place in the request, as the message names it.
   */
  readonly check: (load: LoadOf<K>, index: number, context: CheckContext) => SolverError | undefined
  /** The load's part, or why its faces cannot carry it. */
  readonly part: (
    load: LoadOf<K>,
    index: number,
    mesh: SolverMesh,
  ) => Result.Result<DeckPart, SolverError>
}

export interface SupportPart<K extends SupportKind> {
  /** As LoadPart's: after the shared check that every node index is in the mesh. */
  readonly check: (support: SupportOf<K>, index: number) => SolverError | undefined
  readonly part: (support: SupportOf<K>, index: number, mesh: SolverMesh) => DeckPart
}

export const badRequest = (message: string, fix: string): SolverError =>
  solverError("BadRequest", message, fix)

export const finiteVec = (v: Vec3): boolean => v.every(Number.isFinite)

/** A surface load's faces: at least one, each an element of this mesh and a face 1 to 4. */
export const checkFaces = (
  faces: readonly ElementFace[],
  index: number,
  { elementCount }: CheckContext,
): SolverError | undefined =>
  faces.length === 0 ||
  faces.some(([e, f]) => !Number.isInteger(e) || e < 0 || e >= elementCount || !(f >= 1 && f <= 4))
    ? badRequest(
        `Load ${index} has no element faces or one out of range.`,
        "Resolve the load target to element faces of this mesh.",
      )
    : undefined

export const checkFinite = (finite: boolean, index: number): SolverError | undefined =>
  finite
    ? undefined
    : badRequest(`Load ${index} has a non-finite value.`, "Pass finite numbers in N or MPa.")

export const loadPartId = (index: number): string => `load-${index + 1}`
export const supportPartId = (index: number): string => `support-${index + 1}`
