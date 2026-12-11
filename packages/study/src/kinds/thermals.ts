import type { ThermalAdd, ThermalKind } from "@loadpath/contracts"

/*
 * What each thermal boundary kind means to the study (docs/specs/study-types/04 §4): its labels,
 * its sentences, and how it bears on whether heat has somewhere to go. Code elsewhere asks this
 * table, never `kind === "…"` (test/no-kind-switch.test.ts).
 */

export type ThermalOf<K extends ThermalKind> = Extract<ThermalAdd, { readonly kind: K }>

/** How a quantity reads in a sentence: as typed, in Loadpath's number style. */
type QuantityWords = (q: { readonly text: string }) => string

export interface ThermalStudy<K extends ThermalKind> {
  /** The tree's default label stem: "Convection" gives "Convection-2". */
  readonly label: string
  /** What a sentence calls one, lowercase. */
  readonly noun: string
  /** The tree's short sentence: "Convection 25 W/(m^2*K) to 20 °C on the fins". */
  readonly short: (c: ThermalOf<K>, at: string, q: QuantityWords) => string
  /** The setup restated, for study.check's intent: "Cooled by convection … on the fins." */
  readonly sentence: (c: ThermalOf<K>, at: string, q: QuantityWords) => string
  /** True when it holds faces at a temperature: a steady solve then has a unique answer. */
  readonly fixesTemperature: boolean
  /** True when it can carry heat out of the part (a steady state needs a way out). */
  readonly removesHeat: (c: ThermalOf<K>) => boolean
  /** True when its time profile (transient) is honoured; a steady study uses its value. */
  readonly varies: boolean
  /** Why its value looks like a unit slip, in one sentence; null when it is plausible. */
  readonly suspicious: (c: ThermalOf<K>) => string | null
}

/** Heat applied far beyond anything a part on a bench sees: a unit slip (spec 04 §4). */
const MAX_FLUX = 1e3 // mW/mm² (1 MW/m²)
const MAX_FILM = 50 // mW/(mm²·K) (50,000 W/(m²·K); boiling water is about 10⁴)
const PLAUSIBLE = () => null

const on = (at: string) => (at === "" ? "" : ` on ${at}`)

const coefficientWords = (c: ThermalOf<"convection">, q: QuantityWords): string =>
  c.coefficient === undefined ? "from the air" : q(c.coefficient)

export const THERMAL_STUDY: { readonly [K in ThermalKind]: ThermalStudy<K> } = {
  temperature: {
    label: "Temperature",
    noun: "fixed temperature",
    short: (c, at, q) => `Temperature ${q(c.value)}${on(at)}`,
    sentence: (c, at, q) => `Held at ${q(c.value)}${on(at)}.`,
    fixesTemperature: true,
    removesHeat: () => true,
    varies: true,
    suspicious: PLAUSIBLE,
  },
  convection: {
    label: "Convection",
    noun: "convection",
    short: (c, at, q) => `Convection ${coefficientWords(c, q)} to ${q(c.ambient)}${on(at)}`,
    sentence: (c, at, q) =>
      `Cooled by convection to ${q(c.ambient)} (film coefficient ${coefficientWords(c, q)})${on(at)}.`,
    fixesTemperature: false,
    removesHeat: () => true,
    varies: false,
    suspicious: (c) =>
      (c.coefficient?.value ?? 0) > MAX_FILM
        ? `A film coefficient of ${c.coefficient?.text ?? ""} is above 50,000 W/(m²·K), beyond boiling water (about 10⁴).`
        : null,
  },
  heatFlux: {
    label: "Heat Flux",
    noun: "heat flux",
    short: (c, at, q) => `Heat flux ${q(c.value)}${on(at)}`,
    sentence: (c, at, q) =>
      c.value.value > 0
        ? `Heat flows in at ${q(c.value)}${on(at)}.`
        : `Heat is drawn out at ${q(c.value)}${on(at)}.`,
    fixesTemperature: false,
    removesHeat: (c) => c.value.value < 0,
    varies: true,
    suspicious: (c) =>
      Math.abs(c.value.value) > MAX_FLUX
        ? `A heat flux of ${c.value.text} is more than 1 MW/m², beyond what reaches a part outside a furnace or a laser spot.`
        : null,
  },
  heatPower: {
    label: "Heat Power",
    noun: "heat power",
    short: (c, at, q) => `Heat power ${q(c.value)}${at === "" ? " in the whole part" : on(at)}`,
    sentence: (c, at, q) =>
      at === ""
        ? `${q(c.value)} of heat generated in the whole part.`
        : `${q(c.value)} of heat into ${at}.`,
    fixesTemperature: false,
    removesHeat: (c) => c.value.value < 0,
    varies: true,
    suspicious: PLAUSIBLE,
  },
  radiation: {
    label: "Radiation",
    noun: "radiation",
    short: (c, at, q) => `Radiation ε ${c.emissivity} to ${q(c.ambient)}${on(at)}`,
    sentence: (c, at, q) =>
      `Radiating to surroundings at ${q(c.ambient)} (emissivity ${c.emissivity})${on(at)}.`,
    fixesTemperature: false,
    removesHeat: () => true,
    varies: false,
    suspicious: PLAUSIBLE,
  },
}

/** A thermal command's entry, taking that command (each entry takes its own kind's). */
export const thermalStudyOf = <K extends ThermalKind>(c: ThermalOf<K>): ThermalStudy<K> =>
  THERMAL_STUDY[c.kind as K]
