import {
  CRITERION_KEYS,
  type IntentLine,
  type SetBy,
  type Vec3,
  dot,
  formatPoint,
  formatQuantity,
  formatVector,
  tidyNumbers,
} from "@loadpath/contracts"
import { criteriaPhrases } from "@loadpath/text"
import { Result } from "effect"
import { directionText, patchWordsOn, selectorWords } from "./describe"
import { loadDirection } from "./direction"
import type { LoadedGeometry } from "./features"
import {
  type Item,
  type LoadItem,
  type Recorded,
  type Study,
  type SupportItem,
  type Target,
  itemsOf,
  loadedGeometry,
  targetFaces,
} from "./model"
import { facesPlace } from "./places"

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
  AXES.find(([, axis]) => dot(v, axis) > 0.9995)?.[0] ?? formatVector(v)

/** Where a target is, in place words ("the left hole in the base"); never a face id. */
export const targetWords = (target: Target, geometry: LoadedGeometry | null): string => {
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

const ADDED_BY = { support: "support.add", load: "load.add", refine: "mesh.refine" } as const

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
  const adds = study.history.filter((h) => h.cmd.cmd === ADDED_BY[item.kind])
  if (adds.length !== study.counters[item.kind]) return undefined
  return adds[Number(item.id.slice(item.id.indexOf("-") + 1)) - 1]
}

const suppressedWords = (item: Item): string =>
  item.suppressed ? " It is suppressed, so the solve leaves it out." : ""

const SUPPORT_WORDS: { readonly [K in SupportItem["command"]["kind"]]: (at: string) => string } = {
  fixed: (at) => `Held fixed at ${at}.`,
  pinned: (at) => `Pinned at ${at}: held in place, free to turn about the hole's axis.`,
  sliding: (at) =>
    `Held on a sliding support at ${at}: no motion through it, free to slide along it.`,
}

const supportSentence = (item: SupportItem, geometry: LoadedGeometry | null): string =>
  `${SUPPORT_WORDS[item.command.kind](targetWords(item.target, geometry))}${suppressedWords(item)}`

/**
 * Which way a load acts, in words: "along −Z (down)", or for a direction taken from the part
 * "normal to the top of the base, into the part, which is −Z (down)".
 */
export const loadDirectionWords = (item: LoadItem, geometry: LoadedGeometry | null): string => {
  const c = item.command
  if (c.kind === "pressure") return ""
  const resolved = loadDirection(item, geometry)
  if (resolved === null || Result.isFailure(resolved))
    return `${directionText(c.direction, geometry)}, which gives no direction on the part now`
  const { direction, words } = resolved.success
  const along = directionWords(direction.vector)
  return words === "" ? `along ${along}` : `${words}, which is ${along}`
}

const loadSentence = (item: LoadItem, geometry: LoadedGeometry | null): string => {
  const c = item.command
  const at = item.target === null ? "the whole part" : targetWords(item.target, geometry)
  const way = loadDirectionWords(item, geometry)
  // "normal to the top of the base, into the part, which is −Z (down), on …" needs its comma.
  const onAt = way.includes(",") ? `, on ${at}` : ` on ${at}`
  const said = (() => {
    switch (c.kind) {
      case "force":
        return `Loaded by a ${forceWords(c.value)} force ${way}${onAt}.`
      case "bearing":
        return `Loaded by a ${forceWords(c.value)} bearing load ${way}${onAt}, as a pin or bolt presses it.`
      case "remote":
        return `Loaded by a ${forceWords(c.value)} force ${way}, applied at ${formatPoint(c.point)} and carried through ${at}.`
      case "pressure":
        return c.value.value > 0
          ? `Loaded by a ${quantityWords(c.value)} pressure pushing into ${at}.`
          : `Loaded by a ${quantityWords(c.value)} suction pulling away from ${at}.`
      case "gravity":
        return `Gravity of ${quantityWords(c.value)} along ${directionWords(c.direction.vector)} on ${at}.`
    }
  })()
  return `${said}${suppressedWords(item)}`
}

/** The setup in words: material, supports, loads, then what the verdict judges by. */
export const intentOf = (study: Study): readonly IntentLine[] => {
  const geometry = loadedGeometry(study)
  const since = sinceCleared(study.history)
  const material: IntentLine =
    study.material === null
      ? { topic: "material", sentence: "No material.", setBy: null }
      : {
          topic: "material",
          sentence: `Material: ${study.material.properties.name}${
            study.material.properties.yield === null
              ? ", with no yield strength (no safety factor)"
              : `, yield ${formatQuantity(study.material.properties.yield, "pressure")}`
          }${study.material.properties.printed ? ", 3D printed" : ""}.`,
          setBy: setByOf(since.findLast((h) => h.cmd.cmd === "material.assign")),
        }
  const itemLine = (topic: "support" | "load", item: Item, sentence: string): IntentLine => ({
    topic,
    sentence,
    item: item.id,
    setBy: setByOf(itemEntry(study, item)),
  })
  const supports = itemsOf(study, "support")
  const loads = itemsOf(study, "load")
  const phrases = criteriaPhrases(study.analysis)
  return [
    material,
    ...(supports.length === 0
      ? [{ topic: "support", sentence: "Nothing is held.", setBy: null } as const]
      : supports.map((s) => itemLine("support", s, supportSentence(s, geometry)))),
    ...(loads.length === 0
      ? [{ topic: "load", sentence: "Nothing is loaded.", setBy: null } as const]
      : loads.map((l) => itemLine("load", l, loadSentence(l, geometry)))),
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
