import {
  type Author,
  type ConnectorAdd,
  type ThermalAdd,
  type ContactSet,
  type Direction,
  type DirectionSpec,
  type GeometryImport,
  type GeometryIndex,
  type UpAxis,
  type ItemId,
  type ItemUpdate,
  type LoadAdd,
  type LoadpathError,
  type MaterialAssign,
  type Body,
  type Box,
  type MeshRefine,
  type MeshRefineBall,
  type MutatingCommand,
  type RematchReport,
  type TargetSelector,
  type SupportAdd,
  closestMatches,
  formatSelector,
  commandText,
  decodeCommand,
  directionRefParts,
  encodeCommand,
  isDirectionRef,
  loadpathError,
  makeItemId,
  fatigueDataOf,
  materialLibrary,
  plasticCurveData,
  quoteList,
  prerequisiteError,
} from "@loadpath/contracts"
import { type ChangeFact, type PlainText, changeText } from "@loadpath/text"
import { wholeBodies, withBodyMaterial } from "./bodies"
import { Result } from "effect"
import { setAnalysis, setGoal } from "./analysis-kinds"
import { confirmTarget } from "./confirm"
import {
  bodiesCalled,
  criterionEdits,
  goalWords,
  fieldEdit,
  fileWords,
  itemWords,
  materialWords,
  meshSizeWords,
  replacingWords,
  setPlace,
  turnedWords,
  typeEdit,
  wordsContext,
} from "./describe"
import { referenceDirection } from "./direction"
import { type DrawnFaces, NO_DRAWN_FACES } from "./drawn"
import { type LoadedGeometry, loadGeometry } from "./features"
import {
  type Item,
  type ItemOf,
  type LoadItem,
  type Material,
  type NamedSet,
  type Recorded,
  type RefinementItem,
  type Study,
  type StudyGeometrySource,
  type SupportItem,
  type Target,
  emptyStudy,
  findItem,
  insertItem,
  loadedGeometry,
  nextItemNumber,
} from "./model"
import { detectUp } from "./up-axis"
import { addToReport, emptyReport, matcherFor, rematchTarget } from "./rematch"
import { resolveSelector } from "./resolve"
import { kindEntryOf, kindRefusal } from "./kinds/available"
import { connectorStudyOf } from "./kinds/connectors"
import { loadFits } from "./kinds/loads"
import { supportFits } from "./kinds/supports"
import { readAgain } from "./read-again"
import { interfaceNamed, replacedBy } from "./set-connection"

/** Mutating commands `applyCommand` handles. geometry.import needs the index: see {@link importGeometry}. */
export type StudyCommand = Exclude<MutatingCommand, GeometryImport>

export interface Applied {
  readonly study: Study
  readonly entry: Recorded
  /** Ids of items this command created (support.add, load.add, mesh.refine). */
  readonly created: readonly ItemId[]
}

const noGeometry = (what: string): LoadpathError =>
  prerequisiteError("part", `Loadpath cannot ${what}`)

const requireGeometry = (
  study: Study,
  what: string,
): Result.Result<LoadedGeometry, LoadpathError> =>
  study.geometry.status === "loaded"
    ? Result.succeed(study.geometry.geometry)
    : Result.fail(noGeometry(what))

/** The geometry with the view's up axis set; null when there is no part to set it on. */
const withUp = (geometry: Study["geometry"], up: UpAxis | undefined): Study["geometry"] | null => {
  if (up === undefined) return geometry
  if (geometry.status === "none") return null
  return { ...geometry, source: { ...geometry.source, up } }
}

/** The target `selector` names now, with the geometry it was resolved against. */
const resolveOn = (
  study: Study,
  selector: TargetSelector,
  what: string,
): Result.Result<{ readonly target: Target; readonly geometry: LoadedGeometry }, LoadpathError> =>
  Result.flatMap(requireGeometry(study, what), (geometry) =>
    Result.map(
      resolveSelector(selector, { geometry, selections: study.selections }),
      (members) => ({ target: { selector, members, status: "ok" as const }, geometry }),
    ),
  )

const resolveTarget = (
  study: Study,
  selector: TargetSelector,
  what: string,
): Result.Result<Target, LoadpathError> =>
  Result.map(resolveOn(study, selector, what), ({ target }) => target)

export const materialFrom = (command: MaterialAssign, createdBy: Author): Material => {
  if ("material" in command) {
    const entry = materialLibrary[command.material]
    return { command, id: entry.id, properties: entry, createdBy }
  }
  const c = command.custom
  return {
    command,
    id: null,
    createdBy,
    properties: {
      name: c.name,
      E: c.E.value,
      nu: c.nu,
      density: c.density.value,
      yield: c.yield?.value ?? null,
      printed: c.printed ?? false,
      ...(c.ultimate === undefined ? {} : { ultimate: c.ultimate.value }),
      ...(c.plastic === undefined ? {} : { plastic: plasticCurveData(c.plastic) }),
      ...(c.fatigue === undefined ? {} : { fatigue: fatigueDataOf(c.fatigue) }),
      thermalExpansion: c.expansion?.value ?? null,
      thermalConductivity: c.conductivity?.value ?? null,
      specificHeat: c.specificHeat?.value ?? null,
      ...(c.thermalReference === undefined ? {} : { thermalReference: c.thermalReference.value }),
    },
  }
}

interface ItemBase {
  readonly id: ItemId
  readonly suppressed: boolean
  readonly createdBy: Author
}

const buildSupport = (
  study: Study,
  command: SupportAdd,
  base: ItemBase,
): Result.Result<SupportItem, LoadpathError> => {
  const refused = kindRefusal(command)
  if (refused !== null) return Result.fail(refused)
  return Result.flatMap(resolveOn(study, command.target, "add a support"), ({ target, geometry }) =>
    Result.map(supportFits(command.kind, target, geometry), (): SupportItem => ({
      ...base,
      kind: "support",
      command,
      target,
    })),
  )
}

/**
 * A load's direction on the part: a fixed one as written, a reference resolved to its faces (or
 * `kept`, the re-matched faces of the item being updated, when its direction did not change) and
 * refused when those faces give no such direction.
 */
const directionOn = (
  study: Study,
  spec: DirectionSpec,
  geometry: LoadedGeometry,
  kept: Target | undefined,
): Result.Result<
  { readonly direction: Direction; readonly reference: Target | undefined },
  LoadpathError
> => {
  if (!isDirectionRef(spec)) return Result.succeed({ direction: spec, reference: undefined })
  const resolved: Result.Result<Target, LoadpathError> =
    kept === undefined
      ? resolveTarget(study, directionRefParts(spec).target, "take a direction from the part")
      : Result.succeed(kept)
  return Result.flatMap(resolved, (reference) =>
    Result.map(referenceDirection(spec, reference, geometry), ({ direction }) => ({
      direction,
      reference,
    })),
  )
}

/** An item a command built, and what the study changed in what it was given, if anything. */
interface Built<I extends Item> {
  readonly item: I
  readonly note?: PlainText
}

const built = <I extends Item>(r: Result.Result<I, LoadpathError>) =>
  Result.map(r, (item): Built<I> => ({ item }))

const buildLoad = (
  study: Study,
  command: LoadAdd,
  base: ItemBase,
  kept?: Target,
): Result.Result<Built<LoadItem>, LoadpathError> => {
  const refused = kindRefusal(command)
  if (refused !== null) return Result.fail(refused)
  // A load on the whole part (gravity) has no target.
  if (!("target" in command)) {
    return built(
      Result.map(requireGeometry(study, `add ${kindEntryOf(command).noun}`), (): LoadItem => ({
        ...base,
        kind: "load",
        command,
        target: null,
      })),
    )
  }
  return Result.flatMap(resolveOn(study, command.target, "add a load"), ({ target, geometry }) => {
    // A load with no direction of its own (a pressure acts along each face's normal).
    if (!("direction" in command))
      return Result.succeed<Built<LoadItem>>({ item: { ...base, kind: "load", command, target } })
    return Result.flatMap(
      directionOn(study, command.direction, geometry, kept),
      ({ direction, reference }) =>
        Result.map(loadFits(command.kind, target, direction, geometry), (fit): Built<LoadItem> => {
          const turned = fit.turned > 0
          // A direction written as numbers is stored as the load acts, so the file says it; one
          // taken from the part stays a reference and is turned again each time it is resolved.
          const item: LoadItem = {
            ...base,
            kind: "load",
            command:
              turned && reference === undefined
                ? { ...command, direction: fit.direction }
                : command,
            target,
            ...(reference === undefined ? {} : { reference }),
          }
          return turned ? { item, note: turnedWords(fit.turned, fit.direction) } : { item }
        }),
    )
  })
}

const buildRefinement = (
  study: Study,
  command: MeshRefine,
  base: ItemBase,
): Result.Result<RefinementItem, LoadpathError> => {
  if (command.by === "around") {
    return Result.flatMap(requireGeometry(study, "refine the mesh"), (geometry) =>
      geometry.index.bodies.some((b) => ballTouches(command.around, b.bbox))
        ? Result.succeed<RefinementItem>({ ...base, kind: "refine", command, target: null })
        : Result.fail(ballMisses(command.around, geometry.index.bodies)),
    )
  }
  return Result.map(
    resolveTarget(study, command.target, "refine the mesh"),
    (target): RefinementItem => ({ ...base, kind: "refine", command, target }),
  )
}

type Ball = MeshRefineBall["around"]

/** True when the ball reaches the part's bounding box: a ball off the part refines nothing. */
const ballTouches = (ball: Ball, box: Box): boolean => {
  const gap = ball.center.map((c, i) => Math.max((box.min[i] ?? 0) - c, 0, c - (box.max[i] ?? 0)))
  return Math.hypot(...gap) <= ball.radius.value
}

const ballMisses = (ball: Ball, bodies: readonly Body[]): LoadpathError =>
  loadpathError(
    "SelectorUnresolved",
    `The ball at [${ball.center.join(", ")}] with radius ${ball.radius.text} reaches no body, so it would refine nothing.`,
    `Put the centre inside the part: ${bodies.map((b) => `${b.id} spans [${b.bbox.min.join(", ")}] to [${b.bbox.max.join(", ")}] mm`).join("; ")}.`,
  )

const replaceItem = (study: Study, item: Item): Study => ({
  ...study,
  items: study.items.map((i) => (i.id === item.id ? item : i)),
})

/** Add an item of `kind` built by `build` under the next id of its kind. */
const addItem = (
  study: Study,
  kind: Item["kind"],
  author: Author,
  build: (base: ItemBase) => Result.Result<Built<Item>, LoadpathError>,
): Result.Result<Change, LoadpathError> => {
  const next = nextId(study, kind)
  return Result.map(
    build({ id: next.id, suppressed: false, createdBy: author }),
    ({ item, note }) => ({
      study: { ...next.study, items: insertItem(next.study.items, item) },
      created: [item.id],
      fact: {
        kind: "added",
        item: itemWords(item, wordsContext(next.study)),
        ...(note === undefined ? {} : { note }),
      },
    }),
  )
}

/**
 * contact.set: one item per interface. The two sides must name exactly one pair of parts that meet,
 * and the kind must fit how they meet; an earlier connection on the same pair is replaced.
 */
const setConnection = (
  study: Study,
  command: ContactSet,
  author: Author,
): Result.Result<Change, LoadpathError> => {
  const refused = kindRefusal(command)
  if (refused !== null) return Result.fail(refused)
  const what = `set ${kindEntryOf(command).noun}`
  return Result.flatMap(resolveOn(study, command.between[0], what), ({ target: a, geometry }) =>
    Result.flatMap(resolveTarget(study, command.between[1], what), (b) =>
      Result.flatMap(interfaceNamed(geometry, command, [a, b]), (named) => {
        const replaced = replacedBy(study, geometry, named)
        const gone = new Set(replaced.map((i) => i.id))
        const rest: Study = { ...study, items: study.items.filter((i) => !gone.has(i.id)) }
        return addItem(rest, "contact", author, (base) =>
          Result.succeed({
            item: { ...base, kind: "contact", command, target: null, targets: [a, b] },
            ...(replaced.length === 0
              ? {}
              : { note: replacingWords(replaced, wordsContext(study)) }),
          }),
        )
      }),
    ),
  )
}

/**
 * connector.add: each of its kind's selectors resolved, and what it solves as worked out once, so
 * holes that do not line up or a bolt larger than its hole are refused now, not at the run.
 */
const buildConnector = (
  study: Study,
  command: ConnectorAdd,
  base: ItemBase,
): Result.Result<ItemOf<"connector">, LoadpathError> => {
  const refused = kindRefusal(command)
  if (refused !== null) return Result.fail(refused)
  const entry = connectorStudyOf(command)
  const what = `add ${kindEntryOf(command).noun}`
  return Result.flatMap(requireGeometry(study, what), (geometry) => {
    const targets: Target[] = []
    for (const selector of entry.selectors(command)) {
      const target = resolveTarget(study, selector, what)
      if (Result.isFailure(target)) return Result.fail(target.failure)
      targets.push(target.success)
    }
    const plan = entry.plan?.(command, targets, geometry)
    if (plan !== undefined && Result.isFailure(plan)) return Result.fail(plan.failure)
    return Result.succeed({ ...base, kind: "connector" as const, command, target: null, targets })
  })
}

/**
 * thermal.add: a boundary on faces, or a heat power in the whole part when it names none. A
 * convection given "air" instead of a film coefficient waits for the correlations of spec 04.
 */
const buildThermal = (
  study: Study,
  command: ThermalAdd,
  base: ItemBase,
): Result.Result<ItemOf<"thermal">, LoadpathError> => {
  const refused = kindRefusal(command)
  if (refused !== null) return Result.fail(refused)
  if ("air" in command && command.air !== undefined)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        "This build cannot work the film coefficient out from the air yet; give the coefficient itself.",
        'Send the same command with "coefficient" in place of "air", e.g. "coefficient": "10 W/(m^2*K)": free convection in air is about 2 to 25 W/(m²·K), forced 25 to 250 (Incropera, Table 1.1).',
        { path: ["air"] },
      ),
    )
  if (!("target" in command) || command.target === undefined)
    return Result.map(
      requireGeometry(study, `add ${kindEntryOf(command).noun}`),
      (): ItemOf<"thermal"> => ({ ...base, kind: "thermal", command, target: null }),
    )
  return Result.map(
    resolveTarget(study, command.target, `add ${kindEntryOf(command).noun}`),
    (target): ItemOf<"thermal"> => ({ ...base, kind: "thermal", command, target }),
  )
}

const itemNotFound = (study: Study, id: string): LoadpathError => {
  const ids = study.items.map((i) => i.id)
  const suggestions = closestMatches(id, ids)
  return loadpathError(
    "ItemNotFound",
    `There is no item "${id}"${ids.length === 0 ? "; the study has no supports, loads or refinements yet" : `; existing items: ${ids.join(", ")}`}.`,
    suggestions[0] !== undefined
      ? `Did you mean "${suggestions[0]}"?`
      : "Use an id from the study tree or from the result of support.add, load.add or mesh.refine.",
    { suggestions },
  )
}

/** `f` on the item `id`, or ItemNotFound. */
const withItem = (
  study: Study,
  id: ItemId,
  f: (item: Item) => Change,
): Result.Result<Change, LoadpathError> => {
  const item = findItem(study, id)
  return item === undefined ? Result.fail(itemNotFound(study, id)) : Result.succeed(f(item))
}

const updateItem = (study: Study, command: ItemUpdate): Result.Result<Change, LoadpathError> => {
  const item = findItem(study, command.id)
  if (item === undefined) return Result.fail(itemNotFound(study, command.id))
  // A null in the patch takes an optional field out (a bolt's preload).
  const merged = Object.fromEntries(
    Object.entries({
      ...(encodeCommand(item.command) as Record<string, unknown>),
      ...command.patch,
    }).filter(([, v]) => v !== null),
  )
  const wrap = (e: LoadpathError) =>
    loadpathError(e._tag, `Cannot update ${item.id}: ${e.message}`, e.fix, e.details)
  return Result.flatMap(Result.mapError(decodeCommand(merged), wrap), (decoded) => {
    const base = { id: item.id, suppressed: item.suppressed, createdBy: item.createdBy }
    const rebuilt: Result.Result<Built<Item>, LoadpathError> = item.kind === "support" &&
    decoded.cmd === "support.add"
      ? built(buildSupport(study, decoded, base))
      : item.kind === "load" && decoded.cmd === "load.add"
        ? buildLoad(
            study,
            decoded,
            base,
            // A direction the patch leaves alone stays on its (re-matched) faces.
            "direction" in command.patch || !("reference" in item) ? undefined : item.reference,
          )
        : item.kind === "refine" && decoded.cmd === "mesh.refine"
          ? built(buildRefinement(study, decoded, base))
          : item.kind === "connector" && decoded.cmd === "connector.add"
            ? built(buildConnector(study, decoded, base))
            : Result.fail(
                loadpathError(
                  "InvalidCommand",
                  `Cannot update ${item.id}: its command cannot change.`,
                  "Remove the item and add a new one.",
                ),
              )
    return Result.map(Result.mapError(rebuilt, wrap), ({ item: next, note }): Change => {
      const words = wordsContext(study)
      return quiet(replaceItem(study, next), {
        kind: "edited",
        item: itemWords(item, words),
        fields: Object.keys(command.patch).map((field) => fieldEdit(item, next, field, words)),
        ...(note === undefined ? {} : { note }),
      })
    })
  })
}

const nextId = (
  study: Study,
  kind: Item["kind"],
): { readonly id: ItemId; readonly study: Study } => {
  const n = nextItemNumber(study, kind)
  return {
    id: makeItemId(kind, n),
    study: { ...study, counters: { ...study.counters, [kind]: n } },
  }
}

const upsertSelection = (selections: readonly NamedSet[], set: NamedSet): readonly NamedSet[] =>
  selections.some((s) => s.name === set.name)
    ? selections.map((s) => (s.name === set.name ? set : s))
    : [...selections, set]

/** What a command did: the study after it, the items it created, and the fact it records. */
interface Change {
  readonly study: Study
  readonly created: readonly ItemId[]
  readonly fact: ChangeFact
}

/** A change that creates no item. */
const quiet = (study: Study, fact: ChangeFact): Change => ({ study, created: [], fact })

/** True when a target names the set `name` ("holes.mount", "holes.mount[*]", "holes.mount[0]"). */
const namesSet = (target: Target | null, name: string): boolean =>
  target !== null && target.selector.by === "name" && target.selector.name === name

/** The study without the set `name`, and the set it removed. */
const removeSelection = (
  study: Study,
  name: string,
): Result.Result<{ readonly study: Study; readonly removed: NamedSet }, LoadpathError> => {
  const removed = study.selections.find((s) => s.name === name)
  if (removed === undefined) {
    const names = study.selections.map((s) => s.name)
    const suggestions = closestMatches(name, names)
    return Result.fail(
      loadpathError(
        "SelectionNotFound",
        `There is no named set "${name}"${names.length === 0 ? "; the study has no named sets" : `; named sets: ${quoteList(names)}`}.`,
        suggestions[0] !== undefined
          ? `Did you mean "${suggestions[0]}"?`
          : `Run ${commandText({ cmd: "geometry.query" })} to list the named sets.`,
        { suggestions },
      ),
    )
  }
  const items = study.items.filter((i) => namesSet(i.target, name))
  const sets = study.selections.filter((s) => s.name !== name && namesSet(s.target, name))
  if (items.length + sets.length > 0) {
    const users = [...items.map((i) => i.id), ...sets.map((s) => `named set "${s.name}"`)]
    return Result.fail(
      loadpathError(
        "SelectionInUse",
        `Named set "${name}" is still the target of ${users.join(", ")}, so removing it would leave ${users.length === 1 ? "that" : "them"} without a target.`,
        `Remove or retarget (item.update, selection.name) what uses it first: ${[...items.map((i) => commandText({ cmd: "item.remove", id: i.id })), ...sets.map((set) => commandText({ cmd: "selection.remove", name: set.name }))].join(", ")}, then ${commandText({ cmd: "selection.remove", name })}.`,
        { items: items.map((i) => i.id), selections: sets.map((s) => s.name) },
      ),
    )
  }
  return Result.succeed({
    study: { ...study, selections: study.selections.filter((s) => s.name !== name) },
    removed,
  })
}

/** The setup cleared on the same part; geometry, history and id counters stay. */
const newStudy = (study: Study): Study => ({
  ...emptyStudy,
  geometry: study.geometry,
  counters: study.counters,
  history: study.history,
})

const change = (
  study: Study,
  command: StudyCommand,
  author: Author,
): Result.Result<Change, LoadpathError> => {
  const words = wordsContext(study)
  switch (command.cmd) {
    case "study.new":
      return Result.succeed(quiet(newStudy(study), { kind: "study-cleared" }))
    case "selection.remove":
      return Result.map(removeSelection(study, command.name), ({ study: next, removed }) =>
        quiet(next, { kind: "set-removed", place: setPlace(removed, words) }),
      )
    case "selection.confirm":
      return Result.map(confirmTarget(study, command), ({ study: next, fact }) => quiet(next, fact))
    case "selection.name":
      return Result.map(resolveTarget(study, command.target, "name a selection"), (target) => {
        const set: NamedSet = { name: command.name, target, createdBy: author }
        const was = study.selections.find((s) => s.name === command.name)
        return quiet(
          { ...study, selections: upsertSelection(study.selections, set) },
          {
            kind: "set-named",
            place: setPlace(set, words),
            was: was === undefined ? null : setPlace(was, words),
          },
        )
      })
    case "material.assign": {
      const material = materialFrom(command, author)
      const selector = command.target
      if (selector === undefined) {
        const was = study.materials.default
        return Result.succeed(
          quiet(
            { ...study, materials: { ...study.materials, default: material } },
            {
              kind: "material-set",
              from: was === null ? null : materialWords(was),
              to: materialWords(material),
            },
          ),
        )
      }
      return Result.flatMap(
        resolveOn(study, selector, "give bodies a material"),
        ({ target, geometry }) =>
          Result.map(wholeBodies(geometry, target, `"${formatSelector(selector)}"`), (bodies) =>
            quiet(
              {
                ...study,
                materials: withBodyMaterial(geometry, study.materials, bodies, material),
              },
              {
                kind: "body-material-set",
                bodies: bodiesCalled(bodies),
                to: materialWords(material),
              },
            ),
          ),
      )
    }
    case "support.add":
      return addItem(study, "support", author, (base) => built(buildSupport(study, command, base)))
    case "load.add":
      return addItem(study, "load", author, (base) => buildLoad(study, command, base))
    case "mesh.set":
      return Result.succeed(
        quiet(
          { ...study, mesh: { ...study.mesh, size: command.size } },
          {
            kind: "mesh-sized",
            from: meshSizeWords(study.mesh.size),
            to: meshSizeWords(command.size),
          },
        ),
      )
    case "mesh.refine":
      return addItem(study, "refine", author, (base) =>
        built(buildRefinement(study, command, base)),
      )
    case "study.set": {
      const turned = withUp(study.geometry, command.up)
      if (turned === null) return Result.fail(noGeometry("set which way is up"))
      return Result.map(setAnalysis(study.analysis, command), (set) =>
        quiet(
          { ...study, name: command.name ?? study.name, analysis: set.analysis, geometry: turned },
          {
            kind: "criteria-set",
            type: set.changedTo === null ? null : typeEdit(set.changedTo, set.dropped),
            edits: criterionEdits(command, study),
          },
        ),
      )
    }
    case "study.goal":
      return Result.map(setGoal(study.analysis, command.goal), (analysis) =>
        quiet(
          { ...study, analysis },
          {
            kind: "goal-set",
            from: goalWords(study.analysis.goal),
            to: goalWords(command.goal),
          },
        ),
      )
    case "item.update":
      return updateItem(study, command)
    case "item.remove":
      return withItem(study, command.id, (item) =>
        quiet(
          { ...study, items: study.items.filter((i) => i.id !== command.id) },
          { kind: "removed", item: itemWords(item, words) },
        ),
      )
    case "item.suppress":
      return withItem(study, command.id, (item) =>
        quiet(replaceItem(study, { ...item, suppressed: command.suppressed }), {
          kind: "suppressed",
          item: itemWords(item, words),
          suppressed: command.suppressed,
        }),
      )
    case "contact.set":
      return setConnection(study, command, author)
    case "connector.add":
      return addItem(study, "connector", author, (base) =>
        built(buildConnector(study, command, base)),
      )
    case "thermal.add":
      return addItem(study, "thermal", author, (base) => built(buildThermal(study, command, base)))
    // Declared ahead of their builds: each spec that builds one replaces its refusal here.
    case "shell.set":
    case "beam.set":
    case "body.idealise":
      return Result.fail(
        kindRefusal(command) ??
          loadpathError(
            "KindNotAvailable",
            `This build cannot apply ${kindEntryOf(command).noun} yet.`,
            "Update Loadpath.",
          ),
      )
  }
}

/** Append the history entry for `command`, whose change `fact` turned the study into `study`. */
const record = (
  study: Study,
  command: MutatingCommand,
  fact: ChangeFact,
  author: Author,
  at: Date,
): { study: Study; entry: Recorded } => {
  const entry: Recorded = {
    id: `h-${study.history.length + 1}`,
    cmd: command,
    author,
    at: at.toISOString(),
    sentence: changeText(fact),
  }
  return { study: { ...study, history: [...study.history, entry] }, entry }
}

/**
 * Apply a mutating command. Pure: returns the new study, the history entry recorded for it and
 * the ids of created items, or an error that leaves the study unchanged.
 */
export const applyCommand = (
  study: Study,
  command: StudyCommand,
  author: Author,
  at: Date = new Date(),
): Result.Result<Applied, LoadpathError> =>
  Result.map(change(study, command, author), ({ study: next, created, fact }) => ({
    ...record(next, command, fact, author, at),
    created,
  }))

export interface Attached {
  readonly study: Study
  readonly report: RematchReport
}

/** The up axis a freshly imported part opens with (`detectUp`): its program, else its shape. */
const upOfImport = (index: GeometryIndex) =>
  detectUp({ producer: index.source.producer ?? null, faces: index.faces })

/**
 * Load geometry into the study and re-match every named set and item target to it (named sets
 * first, so targets that name a set follow it). Used by geometry.import, study.open and
 * SolidCraft rebuilds. Not recorded in history.
 */
export const attachGeometry = (
  given: Study,
  index: GeometryIndex,
  source?: StudyGeometrySource,
  drawn: DrawnFaces = NO_DRAWN_FACES,
): Attached => {
  const geometry = loadGeometry(index, drawn)
  const study = readAgain(given, geometry)
  const geometrySource =
    source ??
    (study.geometry.status === "none"
      ? {
          kind: index.source.kind,
          path: index.source.path,
          sha256: index.source.sha256,
          up: upOfImport(index),
        }
      : { ...study.geometry.source, sha256: index.source.sha256 })
  const previous = loadedGeometry(study)
  // Every member of every target matched together: one old face never lands on two new ones.
  const matcher = matcherFor(
    [
      ...study.selections.map((s) => s.target),
      ...study.items.flatMap((i) => (i.target === null ? [] : [i.target])),
      ...study.items.flatMap((i) =>
        "reference" in i && i.reference !== undefined ? [i.reference] : [],
      ),
      ...study.items.flatMap((i) => ("targets" in i ? i.targets : [])),
      ...study.materials.bodies.map((e) => e.target),
    ],
    geometry,
    previous,
  )
  let report = emptyReport
  // Each set re-matches against the sets before it, already re-matched.
  const selections: NamedSet[] = []
  for (const set of study.selections) {
    const rematch = rematchTarget(set.target, { geometry, selections, matcher, previous })
    report = addToReport(report, { selection: set.name }, rematch)
    selections.push({ ...set, target: rematch.target })
  }
  const ctx = { geometry, selections, matcher, previous }
  const retarget = <I extends Item>(item: I): I => {
    if (item.target === null) {
      // A connection or a connector: each of its sides follows its faces. A side left waiting is
      // said by study.check (connectorChecks), which a target reference cannot name yet.
      if (!("targets" in item)) return item
      return { ...item, targets: item.targets.map((t) => rematchTarget(t, ctx).target) }
    }
    const rematch = rematchTarget(item.target, ctx)
    report = addToReport(report, { item: item.id }, rematch)
    if (!("reference" in item) || item.reference === undefined)
      return { ...item, target: rematch.target }
    // A direction taken from the part follows its faces too.
    const reference = rematchTarget(item.reference, ctx)
    report = addToReport(report, { item: item.id, of: "direction" }, reference)
    return { ...item, target: rematch.target, reference: reference.target }
  }
  const next: Study = {
    ...study,
    geometry: { status: "loaded", source: geometrySource, geometry },
    selections,
    // A body keeps its own material when its faces are found again; a body lost goes back to
    // the default (study.check names any body left with none).
    materials: {
      ...study.materials,
      bodies: study.materials.bodies.map((e) => ({
        ...e,
        target: rematchTarget(e.target, ctx).target,
      })),
    },
    items: study.items.map(retarget),
  }
  return { study: next, report }
}

/** Apply geometry.import once the server has produced the index for `command.path`. */
export const importGeometry = (
  study: Study,
  command: GeometryImport,
  index: GeometryIndex,
  author: Author,
  at: Date = new Date(),
  drawn: DrawnFaces = NO_DRAWN_FACES,
): Attached & { readonly entry: Recorded } => {
  const before = study.geometry.status === "none" ? null : study.geometry.source.path
  // The same file again keeps the way up the study already shows it; a new one is detected.
  const up =
    before === command.path && study.geometry.status !== "none"
      ? study.geometry.source.up
      : upOfImport(index)
  const attached = attachGeometry(
    study,
    index,
    { kind: index.source.kind, path: command.path, sha256: index.source.sha256, up },
    drawn,
  )
  const fact: ChangeFact = {
    kind: "geometry-imported",
    path: fileWords(command.path),
    replaced: before === null || before === command.path ? null : fileWords(before),
  }
  return { ...record(attached.study, command, fact, author, at), report: attached.report }
}
