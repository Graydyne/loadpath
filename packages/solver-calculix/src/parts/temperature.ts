import { num } from "../cards.ts"
import { missingCards } from "../materials.ts"
import type { DeckPart } from "./types.ts"
import {
  type MaterialCards,
  type SolveTemperature,
  type SolverError,
  type SolverMaterials,
  solverError,
} from "../types.ts"

/*
 * Temperatures in a static step (docs/specs/study-types/06 §6 and 07 §6): the part is stress-free
 * at the reference (`*INITIAL CONDITIONS, TYPE=TEMPERATURE`), and the step loads it with either
 * one uniform temperature or a value per node (`*TEMPERATURE`), which a heat solve on the same
 * mesh gives node for node. With a constant α the thermal strain is α (T − T_ref) (manual §7.57);
 * `ZERO` on `*EXPANSION` is set to the reference too, which stays right if α ever varies.
 */

/** The cards a temperature field adds to a static deck. */
export const temperaturePart = (t: SolveTemperature): DeckPart => ({
  id: "temperature",
  model: (out) => {
    out.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", `NALL, ${num(t.reference)}`)
  },
  step: (out) => {
    out.push("*TEMPERATURE")
    if ("uniform" in t) {
      out.push(`NALL, ${num(t.uniform)}`)
      return
    }
    t.nodal.forEach((value, n) => out.push(`${n + 1}, ${num(value)}`))
  },
})

/** The material cards a temperature field needs: the expansion about the reference. */
export const temperatureCards = (t: SolveTemperature): MaterialCards => ({
  conductivity: false,
  specificHeat: false,
  expansionZero: t.reference,
})

/** Why a temperature field cannot be solved as given; undefined when it can. */
export const temperatureProblem = (
  t: SolveTemperature,
  materials: SolverMaterials,
  nodeCount: number,
): SolverError | undefined => {
  if (missingCards(materials, temperatureCards(t)).length > 0)
    return solverError(
      "BadRequest",
      "The material has no expansion coefficient, which a temperature load needs.",
      "Give the material its thermal expansion coefficient.",
    )
  const values = "uniform" in t ? [t.uniform, t.reference] : [...t.nodal, t.reference]
  if (!values.every(Number.isFinite))
    return solverError("BadRequest", "A temperature is not a finite number.", "Pass °C values.")
  if ("nodal" in t && t.nodal.length !== nodeCount)
    return solverError(
      "BadRequest",
      `The temperature field has ${t.nodal.length} values for a mesh of ${nodeCount} nodes.`,
      "Solve the heat step on the same mesh as the static step.",
    )
  return undefined
}
