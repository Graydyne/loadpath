import type { CommandJson, ThermalKind } from "@loadpath/contracts"
import { THERMAL_STUDY } from "@loadpath/study"
import type { IconName } from "../../components/icon"
import { type QuantityKind, parseField } from "../quantity"
import type { SelectorJson } from "../selection"
import type { ThermalAddJson } from "../study-view"

/*
 * How each heat boundary looks and starts in the UI (docs/specs/study-types/04 §8): its title,
 * icon and tooltip, the faces box, and the value fields its panel shows. One entry per kind, keyed
 * by the contract's ThermalKind, so a new kind does not compile until it has a panel. The panel
 * asks this table, never the kind.
 */

/** A value field of a thermal panel: a quantity in the person's units, or a plain number. */
export interface ThermalField {
  /** The thermal.add key it fills. */
  readonly key: "value" | "ambient" | "coefficient" | "emissivity"
  readonly label: string
  /** One sentence on what it means and what is typical, for the label's tooltip. */
  readonly help: string
  readonly start: string
  /** A quantity with its unit, or a number between `min` and `max` (emissivity). */
  readonly accepts:
    | { readonly kind: "quantity"; readonly quantity: QuantityKind }
    | { readonly kind: "number"; readonly min: number; readonly max: number }
}

export interface ThermalUi {
  /** "Heat Power", as the tree and the report name the kind. */
  readonly title: string
  readonly icon: IconName
  /** One sentence on what it does, for the command bar and the panel's title. */
  readonly tooltip: string
}

export interface ThermalEditor extends ThermalUi {
  /**
   * The viewport's arrows on its faces: "out" for heat leaving (convection, radiation), "signed"
   * into the part for a positive value and out for a negative one, "none" for a held temperature
   * (its faces are tinted only).
   */
  readonly arrows: "none" | "out" | "signed"
  /** "required": it acts on faces; "optional": no faces means the whole part (heat power). */
  readonly faces: "required" | "optional"
  readonly fields: readonly ThermalField[]
}

const TEMPERATURE: QuantityKind = { dimension: "temperature", sign: "any" }

const AMBIENT: ThermalField = {
  key: "ambient",
  label: "Ambient",
  help: "The temperature of the air or surroundings far from the part.",
  start: "20 °C",
  accepts: { kind: "quantity", quantity: TEMPERATURE },
}

export const THERMAL_UI: { readonly [K in ThermalKind]: ThermalEditor } = {
  temperature: {
    title: THERMAL_STUDY.temperature.label,
    arrows: "none",
    icon: "thermal-temperature",
    tooltip: "Holds faces at one temperature, as a heater block or a cooled plate would.",
    faces: "required",
    fields: [
      {
        key: "value",
        label: "Temperature",
        help: "The temperature the faces are held at.",
        start: "100 °C",
        accepts: { kind: "quantity", quantity: TEMPERATURE },
      },
    ],
  },
  convection: {
    title: THERMAL_STUDY.convection.label,
    arrows: "out",
    icon: "thermal-convection",
    tooltip: "Faces cooled or heated by the surrounding air or fluid.",
    faces: "required",
    fields: [
      AMBIENT,
      {
        key: "coefficient",
        label: "Film coefficient",
        help: "Free convection in air is about 2 to 25 W/(m²·K), forced 25 to 250 (Incropera, Table 1.1).",
        start: "10 W/(m^2*K)",
        accepts: {
          kind: "quantity",
          quantity: { dimension: "filmCoefficient", sign: "positive" },
        },
      },
    ],
  },
  heatFlux: {
    title: "Heat flux",
    arrows: "signed",
    icon: "thermal-flux",
    tooltip: "Heat flowing through faces per square metre: sunlight, a heater pad.",
    faces: "required",
    fields: [
      {
        key: "value",
        label: "Heat flux",
        help: "Positive flows into the part, negative draws heat out.",
        start: "1000 W/m^2",
        accepts: { kind: "quantity", quantity: { dimension: "heatFlux", sign: "nonzero" } },
      },
    ],
  },
  heatPower: {
    title: "Heat power",
    arrows: "signed",
    icon: "thermal-power",
    tooltip:
      "A total heat power through faces, or made in the whole part: a chip, a motor's losses.",
    faces: "optional",
    fields: [
      {
        key: "value",
        label: "Power",
        help: "Spread over the faces by area; with no faces, made evenly in the whole part.",
        start: "10 W",
        accepts: { kind: "quantity", quantity: { dimension: "power", sign: "nonzero" } },
      },
    ],
  },
  radiation: {
    title: THERMAL_STUDY.radiation.label,
    arrows: "out",
    icon: "thermal-radiation",
    tooltip: "Faces giving off heat as radiation to surroundings at one temperature.",
    faces: "required",
    fields: [
      {
        key: "emissivity",
        label: "Emissivity",
        help: "0 is a perfect mirror, 1 a black body.",
        start: "0.9",
        accepts: { kind: "number", min: 0, max: 1 },
      },
      AMBIENT,
    ],
  },
}

/** The values a thermal item holds now, as its panel's fields start: what is stored, else the start. */
export const thermalFieldValues = (
  kind: ThermalKind,
  command: ThermalAddJson | null,
): Record<ThermalField["key"], string> => {
  const stored: Partial<Record<ThermalField["key"], unknown>> =
    command === null || command.kind !== kind ? {} : command
  const values: Record<ThermalField["key"], string> = {
    value: "",
    ambient: "",
    coefficient: "",
    emissivity: "",
  }
  for (const f of THERMAL_UI[kind].fields) {
    const v = stored[f.key]
    values[f.key] = typeof v === "string" || typeof v === "number" ? String(v) : f.start
  }
  return values
}

/** A field's value as thermal.add takes it, or null while it is not one it would accept. */
export function fieldValue(f: ThermalField, text: string): string | number | null {
  if (f.accepts.kind === "number") {
    const n = Number(text)
    return text.trim() !== "" && Number.isFinite(n) && n >= f.accepts.min && n <= f.accepts.max
      ? n
      : null
  }
  const parsed = parseField(text, f.accepts.quantity)
  return parsed.ok ? parsed.text : null
}

/**
 * What a thermal panel's OK sends: one thermal.add, or an item.update of the item it edits, with
 * the faces (absent for heat power in the whole part) and every value; or why it cannot yet.
 */
export function thermalCommand(p: {
  readonly kind: ThermalKind
  readonly values: Record<ThermalField["key"], string>
  readonly target: SelectorJson | null
  readonly name: string
  /** The item edited, or null for a new one. */
  readonly editing: string | null
}):
  | { readonly command: CommandJson; readonly reason: null }
  | { readonly command: null; readonly reason: string } {
  const ui = THERMAL_UI[p.kind]
  if (ui.faces === "required" && p.target === null)
    return { command: null, reason: "Pick the faces it acts on." }
  const fields = ui.fields.map((f) => [f.key, fieldValue(f, p.values[f.key])] as const)
  if (fields.some(([, v]) => v === null)) return { command: null, reason: "Fix the values." }
  const sent = {
    ...(p.target === null ? {} : { target: p.target }),
    ...Object.fromEntries(fields),
    ...(p.name ? { name: p.name } : {}),
  }
  return {
    reason: null,
    command:
      p.editing === null
        ? ({ cmd: "thermal.add", kind: p.kind, ...sent } as CommandJson)
        : { cmd: "item.update", id: p.editing, patch: sent },
  }
}
