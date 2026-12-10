import { num } from "./cards.ts"

/*
 * The one writer of `*EQUATION` cards (a source test forbids the keyword anywhere else in the
 * adapter). Every linear constraint of the deck, a support's rows, a spider's rigid links, a bolt's
 * ends, is an `Equation` here, written by `writeEquations`.
 *
 * ccx honours a term on a rotational dof (4 to 6) only where the node is a "knot" of an expanded
 * beam (gen3dmpc.f); anywhere else it maps the term onto a translation of one expanded node and the
 * rotation is lost without a word (spike beam-rotation-equation). So a rotational term takes a
 * `KnottedBeamNode`, which only the shank writer (connectors/shank.ts) makes, together with the
 * stub that forces the knot.
 */

declare const knotted: unique symbol
/** A beam node ccx expands into a knot: the shank writer gave it a stub. */
export type KnottedBeamNode = number & { readonly [knotted]: true }

type TranslationDof = 1 | 2 | 3
type RotationDof = 4 | 5 | 6

/** One term of an equation: a coefficient on a node's dof (0-based node index). */
export type Term =
  | { readonly node: number; readonly dof: TranslationDof; readonly coef: number }
  | { readonly node: KnottedBeamNode; readonly dof: RotationDof; readonly coef: number }

/** Σ coef · u = 0; the first term's dof is the dependent one ccx eliminates. */
export interface Equation {
  readonly terms: readonly [Term, ...Term[]]
}

/** The dependent (node, dof) of an equation, as a key. */
export const dependentKey = (e: Equation): string => `${e.terms[0].node}:${e.terms[0].dof}`

/** Appends the `*EQUATION` cards of `equations`; node ids are index + 1. */
export const writeEquations = (out: string[], equations: readonly Equation[]): void => {
  for (const eq of equations) {
    out.push("*EQUATION", String(eq.terms.length))
    // ccx reads at most four terms (twelve entries) from one line.
    for (let i = 0; i < eq.terms.length; i += 4)
      out.push(
        eq.terms
          .slice(i, i + 4)
          .map((t) => `${t.node + 1}, ${t.dof}, ${num(t.coef)}`)
          .join(", "),
      )
  }
}
