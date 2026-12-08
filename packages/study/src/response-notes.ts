import {
  type SlipQuantity,
  type SuggestedFix,
  commandQuantity,
  formatNumber,
} from "@loadpath/contracts"
import { LOAD_STUDY } from "./kinds/loads"
import { type Study, itemsOf } from "./model"
import { SAFETY_FACTOR_CAP } from "./safety-factor"

/*
 * Spec 51 L6 and L7: what a solved part's response says about its inputs. Neither is a quality
 * check, since a lightly loaded part and a flexible one are both real; each is a verdict note
 * with the fix that undoes the likeliest slip, on the largest load.
 */

/** Above this fraction of its size a part moves further than a linear analysis can follow. */
const LARGE_DISPLACEMENT = 0.1

/** The largest active force load, else the largest pressure: the one a unit slip most moves. */
const largestLoad = (study: Study) => {
  const loads = itemsOf(study, "load").filter((l) => !l.suppressed)
  for (const magnitude of ["force", "pressure"] as const) {
    const quantity: SlipQuantity = magnitude === "force" ? "force" : "stress"
    const of = loads.flatMap((l) => {
      const c = l.command
      return LOAD_STUDY[c.kind].magnitude === magnitude && "value" in c
        ? [{ id: l.id, value: c.value, quantity }]
        : []
    })
    const largest = of.reduce<(typeof of)[number] | undefined>(
      (best, l) =>
        best === undefined || Math.abs(l.value.value) > Math.abs(best.value.value) ? l : best,
      undefined,
    )
    if (largest !== undefined) return largest
  }
  return undefined
}

/** The largest load's item.update with its value times `factor`. */
const scaledLoad = (study: Study, factor: number): SuggestedFix | undefined => {
  const load = largestLoad(study)
  if (load === undefined) return undefined
  const value = commandQuantity(load.value.value * factor, load.quantity)
  return { cmd: "item.update", id: load.id, patch: { value } }
}

export interface ResponseInput {
  readonly study: Study
  /** The lowest safety factor (capped at SAFETY_FACTOR_CAP); null without a yield. */
  readonly minSf: number | null
  /** The largest displacement, mm. */
  readonly displacement: number
  /** The part's bounding-box diagonal, mm. */
  readonly diagonal: number
}

/** The notes L6 and L7 add to a solved verdict, and the fix for the first. */
export const responseNotes = (
  input: ResponseInput,
): { readonly notes: readonly string[]; readonly fix?: SuggestedFix } => {
  const notes: string[] = []
  let fix: SuggestedFix | undefined
  if (input.minSf !== null && input.minSf >= SAFETY_FACTOR_CAP) {
    notes.push(
      "The highest stress is under 0.1 % of yield. If the part should be working hard, check the load's unit (N or kN).",
    )
    fix = scaledLoad(input.study, 1000)
  }
  const share = input.displacement / input.diagonal
  if (input.diagonal > 0 && share > LARGE_DISPLACEMENT) {
    notes.push(
      `The part moves ${formatNumber(input.displacement, 3)} mm, ${formatNumber(share * 100, 2)} % of its size. A linear analysis cannot follow that. Check the load and modulus units. If they are right, the real part would deform beyond this model.`,
    )
    fix ??= scaledLoad(input.study, 1 / 1000)
  }
  return { notes, ...(fix === undefined ? {} : { fix }) }
}
