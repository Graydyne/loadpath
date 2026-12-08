import type {
  Direction,
  ExpectedLoad,
  ExpectedLoadKind,
  Selector,
  SuggestedFix,
} from "@loadpath/contracts"

/*
 * What each load a request can name (study.check `expect.loads`) means to the comparison, one
 * file per kind (kinds/expected/<kind>.ts). expect-loads.ts asks this table, never
 * `e.kind === "…"` (test/no-setup-kind-switch.test.ts).
 */

export type ExpectedOf<K extends ExpectedLoadKind> = Extract<ExpectedLoad, { readonly kind: K }>

export interface ExpectedLoadEntry<K extends ExpectedLoadKind> {
  /** "a 1 kN force along +Y", "a 2 MPa pressure", "gravity of 9.81 m/s^2 along −Z (down)". */
  readonly words: (e: ExpectedOf<K>) => string
  /** The load.add that would add it, when the request says enough to build one. */
  readonly add: (e: ExpectedOf<K>) => SuggestedFix | null
  /**
   * How the setup's loads are held against it: "vector", their resultant against its value and
   * direction (loads of one place add up); "signed", each load's own signed value against its
   * value (a pressure: the sign says into or out of the part).
   */
  readonly compared: "vector" | "signed"
  /** Where the request says it acts; undefined when it says nowhere (or it acts on the whole part). */
  readonly on: (e: ExpectedOf<K>) => Selector | undefined
  /** Which way the request says it acts; undefined when it says none. */
  readonly direction: (e: ExpectedOf<K>) => Direction | undefined
}
