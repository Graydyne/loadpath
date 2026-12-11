import { LOAD_TITLE } from "@loadpath/study"
import { FACES_BOX, type LoadEditor } from "../types"

/** Room temperature: where the part is stress-free unless the load says (spec 06 §3). */
export const STRESS_FREE_AT = "20 °C"

/**
 * The whole part at one service temperature (docs/specs/study-types/06 §8): no faces, no
 * direction; it grows or shrinks from the temperature it is stress-free at.
 */
export const TEMPERATURE_UI: LoadEditor<"temperature"> = {
  title: LOAD_TITLE.temperature,
  icon: "thermal-temperature",
  tooltip:
    "The whole part at a service temperature: it grows or shrinks and the fixtures resist it.",
  defaultValue: "120 °C",
  quantity: { dimension: "temperature", sign: "any" },
  valueLabel: "Temperature",
  help: "The whole part's temperature in service.",
  noun: { one: "temperature load", other: "temperature loads" },
  faces: FACES_BOX,
  patch: false,
  resets: false,
  reference: {
    label: "Stress-free at",
    help: "The temperature the part was assembled at, where it has no thermal stress.",
    start: STRESS_FREE_AT,
  },
  // The stress-free temperature goes only when it is not room temperature, the default.
  draft: ({ value, reference, name }) => ({
    kind: "temperature",
    value,
    ...(reference === null || reference === STRESS_FREE_AT ? {} : { reference }),
    name,
  }),
  command: (d) => ({
    cmd: "load.add",
    kind: "temperature",
    value: d.value,
    ...(d.reference === undefined ? {} : { reference: d.reference }),
  }),
}
