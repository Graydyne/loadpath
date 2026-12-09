import { Result } from "effect"
import { materialTable } from "../../materials.ts"
import { type LoadPart, badRequest, finiteVec, loadPartId } from "../types.ts"

/** Acceleration of gravity on every element, mm/s²: `*DLOAD` GRAV. */
export const GRAVITY_PART: LoadPart<"gravity"> = {
  check: (load, index, { materials }) =>
    !finiteVec(load.accel)
      ? badRequest(
          `Load ${index} has a non-finite acceleration.`,
          "Pass mm/s², e.g. [0, 0, -9810].",
        )
      : !materialTable(materials).every((m) => m.density > 0)
        ? badRequest(
            "Gravity needs a material density above zero.",
            "Set the material density (tonne/mm³; steel 7.85e-9).",
          )
        : undefined,
  part: (load, index) => Result.succeed({ id: loadPartId(index), acceleration: load.accel }),
}
