import {
  type AnalysisType,
  type MaterialProperties,
  type Problem,
  commandText,
  formatQuantity,
} from "@loadpath/contracts"
import { ANALYSIS_KIND } from "./analysis-kinds"
import { studyMaterials } from "./bodies"
import { thermalStudyOf } from "./kinds/thermals"
import { type ItemOf, type Study, itemsOf, targetFaces } from "./model"

/*
 * What heat studies need before they run (docs/specs/study-types/01 §4, 04 §4): the material
 * properties each type reads, something to heat or cool the part, and somewhere for heat to go.
 * A steady part with no fixed temperature and no way for heat to leave has no unique answer, the
 * thermal analogue of a part nothing holds (UnderConstrained).
 */

/** A thermal property a study type reads from the material. */
export type MaterialNeed = "conductivity" | "specificHeat" | "expansion"

interface ThermalRules {
  /** Properties it always reads. */
  readonly needs: readonly MaterialNeed[]
  /** Properties it reads only when the study has heat boundaries (thermal stress from a heat solve). */
  readonly withHeat: readonly MaterialNeed[]
  /** A steady heat solve: some boundary must fix a temperature or carry heat out. */
  readonly needsHeatPath: boolean
  /**
   * What gives it temperatures: "boundaries" needs heat boundaries; "either" takes heat
   * boundaries or one uniform temperature load, not both; "none" reads no temperatures (a uniform
   * temperature load still adds expansion, below).
   */
  readonly temperatures: "boundaries" | "either" | "none"
  /** Whether a uniform temperature load can be solved with its loads (not in a buckling step). */
  readonly takesUniform: boolean
}

/** Per analysis type: what it reads from the material and where its temperatures come from. */
export const THERMAL_RULES: { readonly [K in AnalysisType]: ThermalRules } = {
  static: {
    needs: [],
    withHeat: [],
    needsHeatPath: false,
    temperatures: "none",
    takesUniform: true,
  },
  modal: {
    needs: [],
    withHeat: [],
    needsHeatPath: false,
    temperatures: "none",
    takesUniform: false,
  },
  // CalculiX takes no temperature in a linear buckling step (manual §6.9.4).
  buckling: {
    needs: [],
    withHeat: [],
    needsHeatPath: false,
    temperatures: "none",
    takesUniform: false,
  },
  thermal: {
    needs: ["conductivity"],
    withHeat: [],
    needsHeatPath: true,
    temperatures: "boundaries",
    takesUniform: false,
  },
  thermalStress: {
    needs: ["expansion"],
    withHeat: ["conductivity"],
    needsHeatPath: true,
    temperatures: "either",
    takesUniform: true,
  },
  // A transient may heat without bound: no way out is a valid run (spec 08 §4).
  transientThermal: {
    needs: ["conductivity", "specificHeat"],
    withHeat: [],
    needsHeatPath: false,
    temperatures: "boundaries",
    takesUniform: false,
  },
  fatigue: {
    needs: [],
    withHeat: [],
    needsHeatPath: false,
    temperatures: "none",
    takesUniform: true,
  },
}

interface NeedInfo {
  readonly code: "NoConductivity" | "NoSpecificHeat" | "NoExpansion"
  readonly words: string
  readonly key: "conductivity" | "specificHeat" | "expansion"
  readonly example: string
  readonly has: (m: MaterialProperties) => boolean
}

const NEED: { readonly [N in MaterialNeed]: NeedInfo } = {
  conductivity: {
    code: "NoConductivity",
    words: "thermal conductivity",
    key: "conductivity",
    example: "167 W/(m*K)",
    has: (m) => (m.thermalConductivity ?? 0) > 0,
  },
  specificHeat: {
    code: "NoSpecificHeat",
    words: "specific heat",
    key: "specificHeat",
    example: "896 J/(kg*K)",
    has: (m) => (m.specificHeat ?? 0) > 0,
  },
  expansion: {
    code: "NoExpansion",
    words: "thermal expansion coefficient",
    key: "expansion",
    example: "23.6e-6 /K",
    has: (m) => (m.thermalExpansion ?? 0) > 0,
  },
}

const activeThermals = (study: Study): readonly ItemOf<"thermal">[] =>
  itemsOf(study, "thermal").filter((i) => !i.suppressed)

const uniformLoads = (study: Study): readonly ItemOf<"load">[] =>
  itemsOf(study, "load").filter((i) => !i.suppressed && i.command.kind === "temperature")

/** The material properties this study reads, from its type, its items and its loads. */
export const materialNeeds = (study: Study): readonly MaterialNeed[] => {
  const rules = THERMAL_RULES[study.analysis.type]
  const heat = ANALYSIS_KIND[study.analysis.type].items.thermal !== "ignored"
  const needs = new Set<MaterialNeed>(rules.needs)
  if (heat && activeThermals(study).length > 0) for (const n of rules.withHeat) needs.add(n)
  // A uniform temperature in a study that solves loads expands the part.
  if (ANALYSIS_KIND[study.analysis.type].items.load !== "ignored" && uniformLoads(study).length > 0)
    needs.add("expansion")
  return [...needs]
}

const materialProblems = (study: Study): readonly Problem[] =>
  materialNeeds(study).flatMap((need): readonly Problem[] => {
    const info = NEED[need]
    const lacking = studyMaterials(study).filter((m) => !info.has(m.properties))
    if (lacking.length === 0) return []
    const names = [...new Set(lacking.map((m) => m.properties.name))]
    const title = ANALYSIS_KIND[study.analysis.type].title.toLowerCase()
    return [
      {
        code: info.code,
        severity: "error",
        message: `${names.join(" and ")} ${names.length === 1 ? "has" : "have"} no ${info.words}, which a ${title} study needs.`,
        // No command: a value has to come from the material's datasheet, never be invented.
        fix: `Pick a library material that has one, or give the custom material its ${info.words} from its datasheet, e.g. "${info.key}": "${info.example}" in material.assign's "custom".`,
      },
    ]
  })

const exampleConvection = {
  cmd: "thermal.add",
  kind: "convection",
  target: "face.top",
  ambient: "20 °C",
  coefficient: "10 W/(m^2*K)",
} as const

/** Two fixed temperatures on one face: which one holds is a coin toss. */
const conflictProblems = (items: readonly ItemOf<"thermal">[]): readonly Problem[] => {
  const held = items.flatMap((i) =>
    i.command.kind === "temperature" && i.target !== null
      ? [{ item: i, faces: new Set(targetFaces(i.target)), value: i.command.value }]
      : [],
  )
  const problems: Problem[] = []
  held.forEach((a, n) => {
    for (const b of held.slice(n + 1)) {
      const shared = [...a.faces].filter((f) => b.faces.has(f))
      if (shared.length === 0 || a.value.value === b.value.value) continue
      problems.push({
        code: "ThermalConflict",
        severity: "error",
        message: `Two fixed temperatures, ${formatQuantity(a.value.value, "temperature")} and ${formatQuantity(b.value.value, "temperature")}, hold the same ${shared.length === 1 ? "face" : `${shared.length} faces`}.`,
        fix: "Remove one of them, or give each its own faces.",
        items: [a.item.id, b.item.id],
        faces: shared,
      })
    }
  })
  return problems
}

/** Heat applied far beyond anything a part on a bench sees: a unit slip (spec 04 §4). */
const MAX_FLUX = 1e3 // mW/mm² (1 MW/m²)
const MAX_FILM = 50 // mW/(mm²·K) (50,000 W/(m²·K); boiling water is about 10⁴)

const magnitudeProblems = (items: readonly ItemOf<"thermal">[]): readonly Problem[] =>
  items.flatMap((i): readonly Problem[] => {
    const c = i.command
    const flux = c.kind === "heatFlux" ? Math.abs(c.value.value) : 0
    const film = c.kind === "convection" ? (c.coefficient?.value ?? 0) : 0
    if (flux <= MAX_FLUX && film <= MAX_FILM) return []
    return [
      {
        code: "SuspiciousMagnitude",
        severity: "warning",
        message:
          flux > MAX_FLUX
            ? `A heat flux of ${c.kind === "heatFlux" ? c.value.text : ""} is more than 1 MW/m², beyond what reaches a part outside a furnace or a laser spot.`
            : `A film coefficient of ${c.kind === "convection" ? (c.coefficient?.text ?? "") : ""} is above 50,000 W/(m²·K), beyond boiling water (about 10⁴).`,
        fix: "Check the unit: W/m² and W/(m²·K), not per mm².",
        items: [i.id],
      },
    ]
  })

/** The heat-related problems of a study: what its type needs and whether heat can go anywhere. */
export const thermalChecks = (study: Study): readonly Problem[] => {
  const type = study.analysis.type
  const rules = THERMAL_RULES[type]
  const kind = ANALYSIS_KIND[type]
  const items = kind.items.thermal === "ignored" ? [] : activeThermals(study)
  const uniform = kind.items.load === "ignored" ? [] : uniformLoads(study)
  const problems: Problem[] = [...materialProblems(study)]
  if (rules.temperatures === "boundaries" && items.length === 0)
    problems.push({
      code: "NoThermal",
      severity: "error",
      message: "Nothing heats or cools the part, so there are no temperatures to work out.",
      fix: `Add what heats it and what cools it, e.g. ${commandText({ cmd: "thermal.add", kind: "heatPower", target: "face.bottom", value: "10 W" })} and ${commandText(exampleConvection)}.`,
    })
  if (rules.temperatures === "either" && items.length === 0 && uniform.length === 0)
    problems.push({
      code: "NoThermal",
      severity: "error",
      message:
        "Nothing sets the part's temperatures: there are no thermal loads and no temperature load.",
      fix: `Add thermal loads (e.g. ${commandText(exampleConvection)}), or a uniform temperature with ${commandText({ cmd: "load.add", kind: "temperature", value: "120 °C" })}, or switch to Static.`,
    })
  if (rules.temperatures === "either" && items.length > 0 && uniform.length > 0)
    problems.push({
      code: "ThermalConflict",
      severity: "error",
      message:
        "The study has both thermal loads and a uniform temperature load, so its temperatures are set twice.",
      fix: "Use either a uniform temperature or thermal loads, not both: remove one.",
      items: [...uniform.map((i) => i.id), ...items.map((i) => i.id)],
    })
  if (rules.needsHeatPath && items.length > 0) {
    const way = items.some((i) => {
      const entry = thermalStudyOf(i.command)
      return entry.fixesTemperature || entry.removesHeat(i.command)
    })
    if (!way)
      problems.push({
        code: "NoHeatPath",
        severity: "error",
        message:
          "Heat has nowhere to go: no face is held at a temperature or cooled, so a steady state does not exist and the temperatures have no unique answer.",
        fix: `Hold a face at a temperature, or cool the faces that meet the air, e.g. ${commandText(exampleConvection)}.`,
        items: items.map((i) => i.id),
      })
  }
  if (kind.items.load !== "ignored" && !rules.takesUniform && uniformLoads(study).length > 0)
    problems.push({
      code: "ThermalConflict",
      severity: "error",
      message: `A ${kind.title.toLowerCase()} study cannot take a temperature load: CalculiX has no thermal load in its step.`,
      fix: "Remove the temperature load, or run a static or thermal stress study for the temperature.",
      items: uniformLoads(study).map((i) => i.id),
    })
  for (const p of conflictProblems(items)) problems.push(p)
  for (const p of magnitudeProblems(items)) problems.push(p)
  return problems
}
