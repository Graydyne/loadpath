import {
  type ExpectedLoad,
  type ExpectedLoadKind,
  type FaceId,
  type Problem,
  type SuggestedFix,
  type Vec3,
  add,
  commandText,
  dot,
  formatQuantity,
  scale,
} from "@loadpath/contracts"
import { LOAD_STUDY, loadEntry } from "./kinds/loads"
import { magnitude } from "@loadpath/text"
import { Result } from "effect"
import { loadDirection } from "./direction"
import { itemLabel } from "./describe"
import { expectedEntry } from "./kinds/expected"
import {
  type Region,
  directionJson,
  factorWords,
  mismatch,
  placeWords,
  regionWords,
  selectorJson,
} from "./expect-words"
import type { LoadedGeometry } from "./features"
import { directionWords, forceWords, quantityWords } from "./intent"
import { type LoadItem, type Study, itemsOf, loadedGeometry, targetFaces } from "./model"

/*
 * The request's loads against the setup's. Each expected load claims the setup loads of its kind
 * on its faces (a force split over several loads is summed), then anything left of its kind
 * elsewhere (the wrong place), then a load of another kind (force for pressure). What no
 * expectation claims is a load the request does not name. Values and directions are compared as
 * parsed quantities and unit vectors.
 */

/** Relative tolerance on a magnitude, as the evals grade loads. */
const VALUE_TOLERANCE = 0.01
/** Directions within 2° agree. */
const SAME_WAY = Math.cos((2 * Math.PI) / 180)

interface Actual {
  readonly item: LoadItem
  readonly family: ExpectedLoadKind
  /** Null for gravity, which acts on the whole part. */
  readonly faces: ReadonlySet<FaceId> | null
  /** Which way it acts now (a direction from the part resolved); null for pressure or none. */
  readonly direction: Vec3 | null
}

export interface ExpectedAt {
  readonly load: ExpectedLoad
  /** The faces `load.on` resolves to; null when it names none or no part is loaded. */
  readonly region: Region | null
}

const valueOf = (a: Actual): number => a.item.command.value.value

const resolvedVector = (item: LoadItem, geometry: LoadedGeometry | null): Vec3 | null => {
  const d = loadDirection(item, geometry)
  return d === null || Result.isFailure(d) ? null : d.success.direction.vector
}

/** The vector a force-like or gravity load applies: magnitude times direction. */
const vectorOf = (a: Actual): Vec3 =>
  a.direction === null ? [0, 0, 0] : scale(a.direction, valueOf(a))

const within = (actual: number, expected: number): boolean =>
  Math.abs(actual - expected) <= VALUE_TOLERANCE * Math.abs(expected)

const onRegion = (a: Actual, region: Region): boolean =>
  a.faces !== null && a.faces.size > 0 && [...a.faces].every((f) => region.faces.has(f))

/** A load's value as typed; a mass also says its weight. */
const valueWords = (a: Actual): string =>
  loadEntry(a.item.command).valueWords(a.item.command, {
    at: "",
    way: "",
    direction: () => "",
    vector: directionWords,
    quantity: quantityWords,
    force: forceWords,
  })

/** "Force-1 (a force of 1 N along +Y on the left hole in the base)". */
const actualWords = (a: Actual, geometry: LoadedGeometry | null): string => {
  const c = a.item.command
  const value = valueWords(a)
  const dir = a.direction === null ? "" : ` along ${directionWords(a.direction)}`
  const at = a.faces === null ? "" : geometry === null ? "" : ` on ${placeWords(geometry, a.faces)}`
  return `${itemLabel(a.item)} (a ${c.kind} of ${value}${dir}${at})`
}

const update = (a: Actual, patch: Record<string, unknown>): SuggestedFix => ({
  cmd: "item.update",
  id: a.item.id,
  patch,
})

/** Value and direction of what a group of loads applies against one expected load. */
const compare = (e: ExpectedLoad, group: readonly Actual[], words: string): readonly Problem[] => {
  const [only] = group.length === 1 ? group : []
  const labels = group.map((a) => itemLabel(a.item)).join(" and ")
  const items = group.map((a) => a.item.id)
  if (expectedEntry(e).compared === "signed") {
    return group.flatMap((a): Problem[] => {
      const actual = valueOf(a)
      if (Math.sign(actual) !== Math.sign(e.value.value)) {
        return [
          mismatch(
            "LoadDirectionMismatch",
            `The request puts ${words}, ${e.value.value > 0 ? "pushing into" : "pulling away from"} the faces, but ${itemLabel(a.item)} ${actual > 0 ? "pushes into" : "pulls away from"} them: the sign is flipped.`,
            `Set its value to the request's: ${commandText(update(a, { value: e.value.text }))}.`,
            { items: [a.item.id], command: update(a, { value: e.value.text }) },
          ),
        ]
      }
      return within(actual, e.value.value)
        ? []
        : [
            mismatch(
              "LoadValueMismatch",
              `The request puts ${words}, but ${itemLabel(a.item)} applies ${quantityWords(a.item.command.value)}: ${factorWords(actual, e.value.value)}.`,
              `Set its value to the request's: ${commandText(update(a, { value: e.value.text }))}.`,
              { items: [a.item.id], command: update(a, { value: e.value.text }) },
            ),
          ]
    })
  }
  const total = group.reduce<Vec3>((sum, a) => add(sum, vectorOf(a)), [0, 0, 0])
  const size = magnitude(total)
  const applies =
    only === undefined
      ? `${labels} apply ${formatQuantity(size, "force")} together`
      : `${labels} applies ${valueWords(only)}`
  const problems: Problem[] = []
  if (!within(size, e.value.value)) {
    const command = only === undefined ? undefined : update(only, { value: e.value.text })
    problems.push(
      mismatch(
        "LoadValueMismatch",
        `The request puts ${words}, but ${applies}: ${factorWords(size, e.value.value)}.`,
        command === undefined
          ? `Change their values with item.update so they add up to ${quantityWords(e.value)}.`
          : `Set its value to the request's: ${commandText(command)}.`,
        { items, ...(command === undefined ? {} : { command }) },
      ),
    )
  }
  const way = expectedEntry(e).direction(e)
  if (way !== undefined && size > 0) {
    const cos = dot(scale(total, 1 / size), way.vector)
    if (cos < SAME_WAY) {
      const direction = directionJson(way)
      const command = only === undefined ? undefined : update(only, { direction })
      const opposite = cos < -SAME_WAY
      problems.push(
        mismatch(
          "LoadDirectionMismatch",
          `The request puts ${words}, but ${labels} ${group.length === 1 ? "points" : "point"} along ${directionWords(scale(total, 1 / size))}${opposite ? ", the opposite way: the sign is flipped" : ""}.`,
          command === undefined
            ? `Change their directions with item.update to ${directionWords(way.vector)}.`
            : `Set its direction to the request's: ${commandText(command)}.`,
          { items, ...(command === undefined ? {} : { command }) },
        ),
      )
    }
  }
  return problems
}

/** How well a candidate matches on value and direction: 0 is both. */
const misfit = (e: ExpectedLoad, a: Actual): number => {
  const way = expectedEntry(e).direction(e)
  return (
    (within(Math.abs(valueOf(a)), Math.abs(e.value.value)) ? 0 : 1) +
    (way !== undefined && a.direction !== null && !(dot(a.direction, way.vector) >= SAME_WAY)
      ? 1
      : 0)
  )
}

const best = (e: ExpectedLoad, candidates: readonly Actual[]): Actual | undefined =>
  candidates.toSorted((a, b) => misfit(e, a) - misfit(e, b))[0]

/** Every way the setup's loads differ from the request's `loads`. */
export const loadProblems = (study: Study, expected: readonly ExpectedAt[]): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  const actual: readonly Actual[] = itemsOf(study, "load")
    .filter((l) => !l.suppressed && l.target?.status !== "lost")
    .flatMap((item): Actual[] => {
      // A kind no request names yet (a torque, a spin) is compared with none.
      const family = LOAD_STUDY[item.command.kind].family
      return family === null
        ? []
        : [
            {
              item,
              family,
              faces: item.target === null ? null : new Set(targetFaces(item.target)),
              direction: resolvedVector(item, geometry),
            },
          ]
    })
  const claimed = new Set<Actual>()
  const free = () => actual.filter((a) => !claimed.has(a))
  const words = ({ load, region }: ExpectedAt) =>
    `${expectedEntry(load).words(load)}${region === null || geometry === null ? "" : ` on ${regionWords(geometry, region)}`}`
  const out = new Map<ExpectedAt, readonly Problem[]>()

  // Its own kind on its own faces (or anywhere, when the request names no place).
  for (const e of expected) {
    const kin = free().filter((a) => a.family === e.load.kind)
    const region = e.region
    const group =
      region === null
        ? [best(e.load, kin)].filter((a) => a !== undefined)
        : kin.filter((a) => onRegion(a, region))
    if (group.length === 0) continue
    for (const a of group) claimed.add(a)
    out.set(e, compare(e.load, group, words(e)))
  }
  // What is left: its kind in the wrong place, another kind, or nothing.
  for (const e of expected) {
    if (out.has(e)) continue
    const said = words(e)
    const requested = expectedEntry(e.load).add(e.load)
    const moved = best(
      e.load,
      free().filter((a) => a.family === e.load.kind),
    )
    if (moved !== undefined && e.region !== null && geometry !== null) {
      claimed.add(moved)
      const on = expectedEntry(e.load).on(e.load)
      const command = on === undefined ? undefined : update(moved, { target: selectorJson(on) })
      out.set(e, [
        mismatch(
          "LoadPlaceMismatch",
          `The request puts ${said}, but ${itemLabel(moved.item)} acts on ${moved.faces === null ? "the whole part" : placeWords(geometry, moved.faces)} instead.`,
          command === undefined
            ? "Move it with item.update."
            : `Move it to the request's faces: ${commandText(command)}.`,
          {
            items: [moved.item.id],
            faces: [...e.region.faces],
            ...(command === undefined ? {} : { command }),
          },
        ),
        ...compare(e.load, [moved], said),
      ])
      continue
    }
    const region = e.region
    const other = free().find((a) => region !== null && onRegion(a, region)) ?? free()[0]
    if (other !== undefined) {
      claimed.add(other)
      out.set(e, [
        mismatch(
          "LoadKindMismatch",
          `The request puts ${said}, but the setup has ${actualWords(other, geometry)}: a ${other.item.command.kind} where the request has a ${e.load.kind}.`,
          `Remove it with ${commandText({ cmd: "item.remove", id: other.item.id })} and add the request's load${requested === null ? " with load.add" : `: ${commandText(requested)}`}.`,
          { items: [other.item.id], ...(requested === null ? {} : { command: requested }) },
        ),
      ])
      continue
    }
    out.set(e, [
      mismatch(
        "LoadMissing",
        `The request puts ${said}, but no load in the setup matches it${actual.length === 0 ? ": nothing is loaded" : ""}.`,
        requested === null ? "Add it with load.add." : `Add it: ${commandText(requested)}.`,
        {
          ...(e.region === null ? {} : { faces: [...e.region.faces] }),
          ...(requested === null ? {} : { command: requested }),
        },
      ),
    ])
  }
  const unexpected = free().map((a) => {
    const command: SuggestedFix = { cmd: "item.remove", id: a.item.id }
    return mismatch(
      "LoadUnexpected",
      `The setup has ${actualWords(a, geometry)}, which the request does not name.`,
      `Remove it if the request does not mean it: ${commandText(command)}.`,
      { items: [a.item.id], command },
    )
  })
  return [...expected.flatMap((e) => out.get(e) ?? []), ...unexpected]
}
