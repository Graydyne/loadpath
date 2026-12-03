import {
  type Author,
  type GeometryImport,
  type GeometryIndex,
  type ItemId,
  type ItemUpdate,
  type LoadAdd,
  type LoadpathError,
  type MaterialAssign,
  type MeshRefine,
  type MutatingCommand,
  type RematchReport,
  type Selector,
  type SupportAdd,
  closestMatches,
  decodeCommand,
  encodeCommand,
  loadpathError,
  makeItemId,
  materialLibrary,
  quoteList,
} from "@loadpath/contracts"
import { Result } from "effect"
import { describeChange } from "./describe"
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
  allItems,
  emptyStudy,
  findItem,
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
    'Import a part first: {"cmd": "geometry.import", "path": "part.step"}.',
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
      ? Result.map(bearingGeometry(target, geometry), () => item)
      : Result.succeed(item)
  })
}

const buildRefinement = (
  study: Study,
  command: MeshRefine,
  base: ItemBase,
): Result.Result<RefinementItem, LoadpathError> =>
  Result.map(resolveTarget(study, command.target, "refine the mesh"), (target) => ({
    ...base,
    kind: "refine",
    command,
    target,
  }))

const replaceItem = (study: Study, item: Item): Study => {
  switch (item.kind) {
    case "support":
      return { ...study, supports: study.supports.map((s) => (s.id === item.id ? item : s)) }
    case "load":
      return { ...study, loads: study.loads.map((l) => (l.id === item.id ? item : l)) }
    case "refine":
      return {
        ...study,
        mesh: {
          ...study.mesh,
          refinements: study.mesh.refinements.map((r) => (r.id === item.id ? item : r)),
        },
      }
  }
}

const itemNotFound = (study: Study, id: string): LoadpathError => {
  const ids = allItems(study).map((i) => i.id)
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

const withItem = (
  study: Study,
  id: ItemId,
  f: (item: Item) => Result.Result<Study, LoadpathError>,
): Result.Result<Study, LoadpathError> => {
  const item = findItem(study, id)
  return item === undefined ? Result.fail(itemNotFound(study, id)) : f(item)
}

const updateItem = (study: Study, command: ItemUpdate): Result.Result<Study, LoadpathError> =>
  withItem(study, command.id, (item) => {
    const merged = { ...(encodeCommand(item.command) as Record<string, unknown>), ...command.patch }
    const wrap = (e: LoadpathError) =>
      loadpathError(e.code, `Cannot update ${item.id}: ${e.message}`, e.fix, e.details)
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
      return Result.map(Result.mapError(rebuilt, wrap), (next) => replaceItem(study, next))
    })
  })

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

interface Change {
  readonly study: Study
  readonly created: readonly ItemId[]
}

const unchangedIds = (study: Study): Change => ({ study, created: [] })

/** True when a target names the set `name` ("holes.mount", "holes.mount[*]", "holes.mount[0]"). */
const namesSet = (target: Target | null, name: string): boolean =>
  target !== null && "name" in target.selector && target.selector.name === name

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
          : 'Run {"cmd": "geometry.query"} to list the named sets.',
        { suggestions },
      ),
    )
  }
  const items = allItems(study).filter((i) => namesSet(i.target, name))
  const sets = study.selections.filter((s) => s.name !== name && namesSet(s.target, name))
  if (items.length + sets.length > 0) {
    const users = [...items.map((i) => i.id), ...sets.map((s) => `named set "${s.name}"`)]
    return Result.fail(
      loadpathError(
        "SelectionInUse",
        `Named set "${name}" is still the target of ${users.join(", ")}, so removing it would leave ${users.length === 1 ? "that" : "them"} without a target.`,
        `Remove or retarget (item.update, selection.name) what uses it first: ${[...items.map((i) => `{"cmd": "item.remove", "id": "${i.id}"}`), ...sets.map((set) => `{"cmd": "selection.remove", "name": "${set.name}"}`)].join(", ")}, then {"cmd": "selection.remove", "name": "${name}"}.`,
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
  switch (command.cmd) {
    case "study.new":
      return Result.succeed(unchangedIds(newStudy(study)))
    case "selection.remove":
      return Result.map(removeSelection(study, command.name), unchangedIds)
    case "selection.name":
      return Result.map(resolveTarget(study, command.target, "name a selection"), (target) =>
        unchangedIds({
          ...study,
          selections: upsertSelection(study.selections, {
            name: command.name,
            target,
            createdBy: author,
          }),
        }),
      )
    case "material.assign":
      return Result.succeed(unchangedIds({ ...study, material: materialFrom(command, author) }))
    case "support.add": {
      const next = nextId(study, "support")
      return Result.map(
        buildSupport(study, command, { id: next.id, suppressed: false, createdBy: author }),
        (item) => ({
          study: { ...next.study, supports: [...next.study.supports, item] },
          created: [item.id],
        }),
      )
    }
    case "load.add": {
      const next = nextId(study, "load")
      return Result.map(
        buildLoad(study, command, { id: next.id, suppressed: false, createdBy: author }),
        (item) => ({
          study: { ...next.study, loads: [...next.study.loads, item] },
          created: [item.id],
        }),
      )
    }
    case "mesh.set":
      return Result.succeed(unchangedIds({ ...study, mesh: { ...study.mesh, size: command.size } }))
    case "mesh.refine": {
      const next = nextId(study, "refine")
      return Result.map(
        buildRefinement(study, command, { id: next.id, suppressed: false, createdBy: author }),
        (item) => ({
          study: {
            ...next.study,
            mesh: { ...next.study.mesh, refinements: [...next.study.mesh.refinements, item] },
          },
          created: [item.id],
        }),
      )
    }
    case "study.set":
      return Result.succeed(
        unchangedIds({
          ...study,
          name: command.name ?? study.name,
          // Absent keeps a criterion; null clears it.
          criteria: {
            targetSafetyFactor:
              command.targetSafetyFactor === undefined
                ? study.criteria.targetSafetyFactor
                : command.targetSafetyFactor,
            maxDisplacement:
              command.maxDisplacement === undefined
                ? study.criteria.maxDisplacement
                : command.maxDisplacement,
          },
        }),
      )
    case "item.update":
      return Result.map(updateItem(study, command), unchangedIds)
    case "item.remove":
      return Result.map(
        withItem(study, command.id, () =>
          Result.succeed({
            ...study,
            supports: study.supports.filter((i) => i.id !== command.id),
            loads: study.loads.filter((i) => i.id !== command.id),
            mesh: {
              ...study.mesh,
              refinements: study.mesh.refinements.filter((i) => i.id !== command.id),
            },
          }),
        ),
        unchangedIds,
      )
    case "item.suppress":
      return Result.map(
        withItem(study, command.id, (item) =>
          Result.succeed(replaceItem(study, { ...item, suppressed: command.suppressed })),
        ),
        unchangedIds,
      )
  }
}

/** Append the history entry for `command`, which turned `before` into `study`. */
const record = (
  before: Study,
  study: Study,
  command: MutatingCommand,
  author: Author,
  at: Date,
): { study: Study; entry: Recorded } => {
  const entry: Recorded = {
    id: `h-${study.history.length + 1}`,
    cmd: command,
    author,
    at: at.toISOString(),
    sentence: describeChange(before, study, command),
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
  Result.map(change(study, command, author), ({ study: next, created }) => ({
    ...record(study, next, command, author, at),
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
): Attached => {
  const geometry = loadGeometry(index)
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
    supports: study.supports.map(retarget),
    loads: study.loads.map(retarget),
    mesh: { ...study.mesh, refinements: study.mesh.refinements.map(retarget) },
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
): Attached & { readonly entry: Recorded } => {
  const attached = attachGeometry(study, index, {
    kind: index.source.kind,
    path: command.path,
    sha256: index.source.sha256,
  })
  return { ...record(study, attached.study, command, author, at), report: attached.report }
}
