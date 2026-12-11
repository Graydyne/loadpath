import {
  convert,
  CRITERION_KEYS,
  formatNumber,
  formatQuantity,
  formatVector,
  type IntentLine,
  printsAsAxis,
  type SetBy,
  tidyNumbers,
  type Vec3,
} from "@loadpath/contracts"
import { criteriaPhrases } from "@loadpath/text"
import { Result } from "effect"
import { directionText, patchWordsOn, selectorWords } from "./describe"
import { loadDirection } from "./direction"
import { ITEM_STUDY } from "./kinds/items"
import { loadEntry } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"
import { thermalStudyOf } from "./kinds/thermals"
import { ANALYSIS_KIND } from "./analysis-kinds"
import type { LoadedGeometry } from "./features"
import { bodyMaterials, soleMaterial, studyMaterials } from "./bodies"
import { bodyWords } from "./body-words"
import {
  type Item,
  type LoadItem,
  type Material,
  type Recorded,
  type Study,
  type SupportItem,
  type Target,
  findItem,
  itemsOf,
  loadedGeometry,
  targetFaces,
} from "./model"
import { facesPlace } from "./places"
import { connectionsOf } from "./connections"

/*
 * The setup restated in plain words, as `study.check` answers it: what holds the part, what loads
 * it and which way, the material and what the verdict judges by. Each line names the history
 * entry that set it, so an agent comparing it with the request knows which command to change.
 * Read it against the request: a study can solve cleanly and still model the wrong thing.
 */

/** A quantity as typed, with Loadpath's number style ("1,000 N"). */
export const quantityWords = (q: { readonly text: string }): string => tidyNumbers(q.text)

/** A force as typed; a mass also says its weight: "5 kg (49.03 N)". */
export const forceWords = (v: {
  readonly text: string
  readonly value: number
  readonly mass: number | null
}): string =>
  v.mass === null ? quantityWords(v) : `${quantityWords(v)} (${formatQuantity(v.value, "force")})`

const AXES = [
  ["+X", [1, 0, 0]],
  ["−X", [-1, 0, 0]],
  ["+Y", [0, 1, 0]],
  ["−Y", [0, -1, 0]],
  ["+Z (up)", [0, 0, 1]],
  ["−Z (down)", [0, 0, -1]],
] as const satisfies readonly (readonly [string, Vec3])[]

/** "+Y", "−Z (down)" (Z is up, as in the place names), or a vector off the axes. */
export const directionWords = (v: Vec3): string =>
  AXES.find(([, axis]) => printsAsAxis(v, axis))?.[0] ?? formatVector(v)

/** Where a target is, in place words ("the left hole in the base"); never a face id. */
const targetWords = (target: Target, geometry: LoadedGeometry | null): string => {
  if (geometry === null) return selectorWords(target.selector, null)
  const place = facesPlace(geometry.places, targetFaces(target))
  const words = target.selector.by === "patch" ? patchWordsOn(target.selector.patch, place) : place
  return target.status === "lost" ? `${words} (its faces were lost when the part changed)` : words
}

const setByOf = (entry: Recorded | undefined): SetBy | null =>
  entry === undefined ? null : { entry: entry.id, cmd: entry.cmd.cmd, author: entry.author }

/** History since the setup was last cleared: what set the material and criteria now in force. */
const sinceCleared = (history: readonly Recorded[]): readonly Recorded[] =>
  history.slice(history.findLastIndex((h) => h.cmd.cmd === "study.new") + 1)

/**
 * The entry that last set an item: its latest edit, else the command that made it. Item numbers
 * come from counters that only grow, one per successful add, so item n is the n-th add, as long
 * as the history holds every add (a file written before history was kept may not: then none).
 */
const itemEntry = (study: Study, item: Item): Recorded | undefined => {
  const edited = study.history.findLast(
    (h) => (h.cmd.cmd === "item.update" || h.cmd.cmd === "item.suppress") && h.cmd.id === item.id,
  )
  if (edited !== undefined) return edited
  const adds = study.history.filter((h) => h.cmd.cmd === ITEM_STUDY[item.kind].addedBy)
  if (adds.length !== study.counters[item.kind]) return undefined
  return adds[Number(item.id.slice(item.id.indexOf("-") + 1)) - 1]
}

const suppressedWords = (item: Item): string =>
  item.suppressed ? " It is suppressed, so the solve leaves it out." : ""

const supportSentence = (item: SupportItem, geometry: LoadedGeometry | null): string =>
  `${SUPPORT_STUDY[item.command.kind].sentence(targetWords(item.target, geometry))}${suppressedWords(item)}`

/**
 * Which way a load acts, in words: "along −Z (down)", or for a direction taken from the part
 * "normal to the top of the base, into the part, which is −Z (down)".
 */
export const loadDirectionWords = (item: LoadItem, geometry: LoadedGeometry | null): string => {
  const c = item.command
  if (!("direction" in c)) return ""
  const resolved = loadDirection(item, geometry)
  if (resolved === null || Result.isFailure(resolved))
    return `${directionText(c.direction, geometry)}, which gives no direction on the part now`
  const { direction, words } = resolved.success
  const along = directionWords(direction.vector)
  return words === "" ? `along ${along}` : `${words}, which is ${along}`
}

const loadSentence = (item: LoadItem, geometry: LoadedGeometry | null): string => {
  const c = item.command
  const said = loadEntry(c).sentence(c, {
    at: item.target === null ? "the whole part" : targetWords(item.target, geometry),
    way: loadDirectionWords(item, geometry),
    direction: (d) => directionText(d, geometry),
    vector: directionWords,
    quantity: quantityWords,
    force: forceWords,
  })
  return `${said}${suppressedWords(item)}`
}

const thermalSentence = (item: Item & { kind: "thermal" }, geometry: LoadedGeometry | null) => {
  const c = item.command
  const at = item.target === null ? "" : targetWords(item.target, geometry)
  return `${thermalStudyOf(c).sentence(c, at, quantityWords)}${suppressedWords(item)}`
}

/** The part's mass in kg, each body by its own material; null without a part or a material for each. */
export const partMassKg = (study: Study): number | null => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return null
  let kg = 0
  for (const { body, material } of bodyMaterials(study, geometry)) {
    if (material === null) return null
    kg += convert("mass", body.volume * material.properties.density, "t", "kg")
  }
  return kg
}

/**
 * The part's mass in words, from its bodies' volume and the material's density: a mass a
 * thousand or a million times off shows a size or density slip at a glance (spec 51 §3.3).
 */
const massWords = (volume: number, density: number): string => {
  const t = volume * density
  const kg = convert("mass", t, "t", "kg")
  if (kg < 0.01) return `${formatNumber(convert("mass", t, "t", "g"), 2)} g`
  if (kg >= 1000) return `${formatNumber(t, 2)} t`
  return `${formatNumber(kg, 2)} kg`
}

/** "Aluminium 6061-T6, 0.43 kg, yield 276 MPa": one material over the volume it fills. */
const materialWords = (material: Material, volume: number | null): string =>
  `${material.properties.name}${volume === null ? "" : `, ${massWords(volume, material.properties.density)}`}${
    material.properties.yield === null
      ? ", with no yield strength (no safety factor)"
      : `, yield ${formatQuantity(material.properties.yield, "pressure")}`
  }${material.properties.printed ? ", 3D printed" : ""}`

/** The material line: one material for the whole part, or each body's. */
const materialSentence = (study: Study, geometry: LoadedGeometry | null): string | null => {
  const sole = soleMaterial(study)
  if (sole !== null) {
    const volume = geometry?.index.bodies.reduce((sum, b) => sum + b.volume, 0) ?? null
    return `Material: ${materialWords(sole, volume)}.`
  }
  if (geometry === null || studyMaterials(study).length === 0) return null
  const each = bodyMaterials(study, geometry).map(
    ({ body, material }) =>
      `${bodyWords(geometry, body.id)} ${material === null ? "has none" : materialWords(material, body.volume)}`,
  )
  return `Materials: ${each.join("; ")}.`
}

/** The setup in words: material, supports, loads, then what the verdict judges by. */
export const intentOf = (study: Study): readonly IntentLine[] => {
  const geometry = loadedGeometry(study)
  const since = sinceCleared(study.history)
  const materialSaid = materialSentence(study, geometry)
  const material: IntentLine =
    materialSaid === null
      ? { topic: "material", sentence: "No material.", setBy: null }
      : {
          topic: "material",
          sentence: materialSaid,
          setBy: setByOf(since.findLast((h) => h.cmd.cmd === "material.assign")),
        }
  const itemLine = (
    topic: "support" | "load" | "thermal" | "connection",
    item: Item,
    sentence: string,
  ): IntentLine => ({
    topic,
    sentence,
    item: item.id,
    setBy: setByOf(itemEntry(study, item)),
  })
  const supports = itemsOf(study, "support")
  const loads = itemsOf(study, "load")
  const thermals = itemsOf(study, "thermal")
  // Each type restates only the items it solves with: a thermal study has no supports to name.
  const uses = ANALYSIS_KIND[study.analysis.type].items
  const phrases = criteriaPhrases(study.analysis)
  const connections: readonly IntentLine[] =
    geometry === null
      ? []
      : connectionsOf(study, geometry).map((c): IntentLine => {
          const item = c.item === null ? undefined : findItem(study, c.item)
          return item === undefined
            ? { topic: "connection", sentence: c.reason, setBy: null }
            : itemLine("connection", item, c.reason)
        })
  return [
    material,
    ...connections,
    ...(uses.support === "ignored"
      ? []
      : supports.length === 0
        ? [{ topic: "support", sentence: "Nothing is held.", setBy: null } as const]
        : supports.map((s) => itemLine("support", s, supportSentence(s, geometry)))),
    ...(uses.load === "ignored"
      ? []
      : loads.length === 0
        ? uses.load === "required"
          ? [{ topic: "load", sentence: "Nothing is loaded.", setBy: null } as const]
          : []
        : loads.map((l) => itemLine("load", l, loadSentence(l, geometry)))),
    ...(uses.thermal === "ignored"
      ? []
      : thermals.length === 0
        ? uses.thermal === "required"
          ? [
              {
                topic: "thermal",
                sentence: "Nothing heats or cools the part.",
                setBy: null,
              } as const,
            ]
          : []
        : thermals.map((t) => itemLine("thermal", t, thermalSentence(t, geometry)))),
    phrases.length === 0
      ? {
          topic: "criteria",
          sentence: "No pass or fail criteria: the verdict reports the numbers only.",
          setBy: null,
        }
      : {
          topic: "criteria",
          sentence: `Pass or fail by: ${phrases.join(", ")}.`,
          setBy: setByOf(
            since.findLast(
              (h) => h.cmd.cmd === "study.set" && CRITERION_KEYS.some((k) => k in h.cmd),
            ),
          ),
        },
  ]
}
