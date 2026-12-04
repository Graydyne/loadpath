import {
  type Author,
  type GeometryImport,
  type GeometryIndex,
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
  type Selector,
  type SupportAdd,
  closestMatches,
  commandText,
  decodeCommand,
  encodeCommand,
  loadpathError,
  makeItemId,
  materialLibrary,
  quoteList,
} from "@loadpath/contracts"
import { type ChangeFact, changeText } from "@loadpath/text"
import { Result } from "effect"
import { setAnalysis } from "./analysis-kinds"
import {
  criterionEdits,
  fieldEdit,
  itemWords,
  materialWords,
  meshSizeWords,
  namedSetWords,
} from "./describe"
import { type DrawnFaces, NO_DRAWN_FACES } from "./drawn"
import { type LoadedGeometry, loadGeometry } from "./features"
import {
  type Item,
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
import { addToReport, emptyReport, rematchTarget } from "./rematch"
import { resolveSelector } from "./resolve"
import { bearingGeometry, supportGeometry } from "./support-geometry"

/** Mutating commands `applyCommand` handles. geometry.import needs the index: see {@link importGeometry}. */
export type StudyCommand = Exclude<MutatingCommand, GeometryImport>

export interface Applied {
  readonly study: Study
  readonly entry: Recorded
  /** Ids of items this command created (support.add, load.add, mesh.refine). */
  readonly created: readonly ItemId[]
}

const noGeometry = (what: string): LoadpathError =>
  loadpathError(
    "NoGeometry",
    `Cannot ${what}: no geometry is loaded.`,
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

const requireGeometry = (
  study: Study,
  what: string,
): Result.Result<LoadedGeometry, LoadpathError> =>
  study.geometry.status === "loaded"
    ? Result.succeed(study.geometry.geometry)
    : Result.fail(noGeometry(what))

/** The target `selector` names now, with the geometry it was resolved against. */
const resolveOn = (
  study: Study,
  selector: Selector,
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
  selector: Selector,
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
): Result.Result<SupportItem, LoadpathError> =>
  Result.flatMap(resolveOn(study, command.target, "add a support"), ({ target, geometry }) =>
    Result.map(supportGeometry(command.kind, target, geometry), (): SupportItem => ({
      ...base,
      kind: "support",
      command,
      target,
    })),
  )

const buildLoad = (
  study: Study,
  command: LoadAdd,
  base: ItemBase,
): Result.Result<LoadItem, LoadpathError> => {
  if (command.kind === "gravity") {
    return Result.map(requireGeometry(study, "add gravity"), (): LoadItem => ({
      ...base,
      kind: "load",
      command,
      target: null,
    }))
  }
  return Result.flatMap(resolveOn(study, command.target, "add a load"), ({ target, geometry }) => {
    const item: LoadItem = { ...base, kind: "load", command, target }
    return command.kind === "bearing"
      ? Result.map(bearingGeometry(target, command.direction, geometry), () => item)
      : Result.succeed(item)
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
  build: (base: ItemBase) => Result.Result<Item, LoadpathError>,
): Result.Result<Change, LoadpathError> => {
  const next = nextId(study, kind)
  return Result.map(build({ id: next.id, suppressed: false, createdBy: author }), (item) => ({
    study: { ...next.study, items: insertItem(next.study.items, item) },
    created: [item.id],
    fact: { kind: "added", item: itemWords(item, loadedGeometry(study)) },
  }))
}

const itemNotFound = (study: Study, id: string): LoadpathError => {
  const ids = study.items.map((i) => i.id)
  const suggestions = closestMatches(id, ids)
  return loadpathError(
    "ItemNotFound",
    `There is no item "${id}"${ids.length === 0 ? "; the study has no supports, loads or refinements yet" : `; existing items: ${ids.join(", ")}`}.`,
    suggestions.length > 0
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
  const merged = { ...(encodeCommand(item.command) as Record<string, unknown>), ...command.patch }
  const wrap = (e: LoadpathError) =>
    loadpathError(e._tag, `Cannot update ${item.id}: ${e.message}`, e.fix, e.details)
  return Result.flatMap(Result.mapError(decodeCommand(merged), wrap), (decoded) => {
    const base = { id: item.id, suppressed: item.suppressed, createdBy: item.createdBy }
    const rebuilt: Result.Result<Item, LoadpathError> =
      item.kind === "support" && decoded.cmd === "support.add"
        ? buildSupport(study, decoded, base)
        : item.kind === "load" && decoded.cmd === "load.add"
          ? buildLoad(study, decoded, base)
          : item.kind === "refine" && decoded.cmd === "mesh.refine"
            ? buildRefinement(study, decoded, base)
            : Result.fail(
                loadpathError(
                  "InvalidCommand",
                  `Cannot update ${item.id}: its command cannot change.`,
                  "Remove the item and add a new one.",
                ),
              )
    return Result.map(Result.mapError(rebuilt, wrap), (next): Change => {
      const geometry = loadedGeometry(study)
      return quiet(replaceItem(study, next), {
        kind: "edited",
        item: itemWords(item, geometry),
        fields: Object.keys(command.patch).map((field) => fieldEdit(item, next, field, geometry)),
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

const removeSelection = (study: Study, name: string): Result.Result<Study, LoadpathError> => {
  if (!study.selections.some((s) => s.name === name)) {
    const names = study.selections.map((s) => s.name)
    const suggestions = closestMatches(name, names)
    return Result.fail(
      loadpathError(
        "SelectionNotFound",
        `There is no named set "${name}"${names.length === 0 ? "; the study has no named sets" : `; named sets: ${quoteList(names)}`}.`,
        suggestions.length > 0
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
  return Result.succeed({ ...study, selections: study.selections.filter((s) => s.name !== name) })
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
  const geometry = loadedGeometry(study)
  switch (command.cmd) {
    case "study.new":
      return Result.succeed(quiet(newStudy(study), { kind: "study-cleared" }))
    case "selection.remove":
      return Result.map(removeSelection(study, command.name), (next) =>
        quiet(next, { kind: "set-removed", name: command.name }),
      )
    case "selection.name":
      return Result.map(resolveTarget(study, command.target, "name a selection"), (target) => {
        const set: NamedSet = { name: command.name, target, createdBy: author }
        return quiet(
          { ...study, selections: upsertSelection(study.selections, set) },
          {
            kind: "set-named",
            name: command.name,
            target: namedSetWords(set, geometry),
            replaced: study.selections.some((s) => s.name === command.name),
          },
        )
      })
    case "material.assign": {
      const material = materialFrom(command, author)
      return Result.succeed(
        quiet(
          { ...study, material },
          {
            kind: "material-set",
            from: study.material === null ? null : materialWords(study.material),
            to: materialWords(material),
          },
        ),
      )
    }
    case "support.add":
      return addItem(study, "support", author, (base) => buildSupport(study, command, base))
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
      return addItem(study, "refine", author, (base) => buildRefinement(study, command, base))
    case "study.set":
      return Result.map(setAnalysis(study.analysis, command), (set) =>
        quiet(
          { ...study, name: command.name ?? study.name, analysis: set.analysis },
          {
            kind: "criteria-set",
            type: set.changedTo === null ? null : { to: set.changedTo, dropped: set.dropped },
            edits: criterionEdits(command, study),
          },
        ),
      )
    case "item.update":
      return updateItem(study, command)
    case "item.remove":
      return withItem(study, command.id, (item) =>
        quiet(
          { ...study, items: study.items.filter((i) => i.id !== command.id) },
          { kind: "removed", item: itemWords(item, geometry) },
        ),
      )
    case "item.suppress":
      return withItem(study, command.id, (item) =>
        quiet(replaceItem(study, { ...item, suppressed: command.suppressed }), {
          kind: "suppressed",
          item: itemWords(item, geometry),
          suppressed: command.suppressed,
        }),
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

/**
 * Load geometry into the study and re-match every named set and item target to it (named sets
 * first, so targets that name a set follow it). Used by geometry.import, study.open and
 * SolidCraft rebuilds. Not recorded in history.
 */
export const attachGeometry = (
  study: Study,
  index: GeometryIndex,
  source?: StudyGeometrySource,
  drawn: DrawnFaces = NO_DRAWN_FACES,
): Attached => {
  const geometry = loadGeometry(index, drawn)
  const geometrySource =
    source ??
    (study.geometry.status === "none"
      ? { kind: index.source.kind, path: index.source.path, sha256: index.source.sha256 }
      : { ...study.geometry.source, sha256: index.source.sha256 })
  let report = emptyReport
  let selections: readonly NamedSet[] = []
  for (const set of study.selections) {
    const rematch = rematchTarget(set.target, { geometry, selections })
    report = addToReport(report, { selection: set.name }, rematch)
    selections = [...selections, { ...set, target: rematch.target }]
  }
  const ctx = { geometry, selections }
  const retarget = <I extends Item>(item: I): I => {
    if (item.target === null) return item
    const rematch = rematchTarget(item.target, ctx)
    report = addToReport(report, { item: item.id }, rematch)
    return { ...item, target: rematch.target }
  }
  const next: Study = {
    ...study,
    geometry: { status: "loaded", source: geometrySource, geometry },
    selections,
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
  const attached = attachGeometry(
    study,
    index,
    { kind: index.source.kind, path: command.path, sha256: index.source.sha256 },
    drawn,
  )
  const before = study.geometry.status === "none" ? null : study.geometry.source.path
  const fact: ChangeFact = {
    kind: "geometry-imported",
    path: command.path,
    replaced: before === command.path ? null : before,
  }
  return { ...record(attached.study, command, fact, author, at), report: attached.report }
}
