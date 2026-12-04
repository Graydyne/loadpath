import {
  type Applied,
  type GeometryHeal,
  type GeometryImport,
  type Healed,
  type HistoryMove,
  type HistoryRedo,
  type HistoryUndo,
  type Imported,
  type ItemId,
  type SetupCommand,
  type StudyApplied,
  commandText,
  type StudyApply,
  loadpathError,
  stepError,
} from "@loadpath/contracts"
import {
  type HistoryMove as TimelineMove,
  type Recorded,
  type Study,
  applyCommand,
  applyCommands,
  checkStudy,
  commit,
  describeEntry,
  historySnapshot,
  importGeometry,
  itemSnapshot,
  redoMove,
  selectionSnapshot,
  undoMove,
} from "@loadpath/study"
import { Result } from "effect"
import { startJob } from "./jobs.ts"
import { resolveRead, resolveWrite } from "./paths.ts"
import { type ImportedGeometry, drawnOf } from "./services.ts"
import { type Call, type Core, type Outcome, attempt } from "./state.ts"

/*
 * Commands that change the setup: one setup command, a batch of them (study.apply), a geometry
 * import, and moves through history.
 */

const noPart = () =>
  loadpathError(
    "NoGeometry",
    "There is no part to heal.",
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

/** The report of an index the mesher made without one (a test's stand-in mesher). */
const EMPTY_REPORT = {
  closed: true,
  repairs: [],
  issues: [],
  counts: {},
  limits: { tinyEdge: 0, sliverWidth: 0, gap: 0 },
} as const

const applied = (entry: Recorded, created: readonly ItemId[]): Applied => ({
  entry: historySnapshot(entry),
  change: entry.sentence,
  sentence: describeEntry(entry),
  created,
})

export const mutate = (core: Core, command: SetupCommand, { author, events }: Call) =>
  Result.map(applyCommand(core.timeline.present, command, author), ({ study, entry, created }) => {
    core.timeline = commit(core.timeline, study)
    core.changed()
    core.emit({ type: "command.applied", entry }, events)
    return applied(entry, created)
  })

/** The named sets a batch named, as the snapshot shows them. */
const namedSets = (study: Study, commands: readonly SetupCommand[]) => {
  const names = new Set(commands.flatMap((c) => (c.cmd === "selection.name" ? [c.name] : [])))
  return study.selections.filter((s) => names.has(s.name)).map(selectionSnapshot)
}

/**
 * study.apply: fold the commands over the study in memory, then commit once (one undo step), or
 * on any failure change nothing and name the failing command. A dry run commits nothing.
 */
export const applyBatch = (
  core: Core,
  command: StudyApply,
  { author, events }: Call,
): Outcome<StudyApplied> => {
  const folded = applyCommands(core.timeline.present, command.commands, author)
  if (Result.isFailure(folded)) {
    const { index, error } = folded.failure
    return Result.fail(stepError(error, index, command.commands[index]?.cmd ?? "?"))
  }
  const { study, steps } = folded.success
  const dryRun = command.dryRun ?? false
  if (!dryRun) {
    core.timeline = commit(core.timeline, study)
    core.changed()
    for (const step of steps) core.emit({ type: "command.applied", entry: step.entry }, events)
  }
  const created = new Set(steps.flatMap((s) => s.created))
  return Result.succeed({
    dryRun,
    applied: steps.map((s) => applied(s.entry, s.created)),
    items: study.items.filter((i) => created.has(i.id)).map((i) => itemSnapshot(study, i)),
    selections: namedSets(study, command.commands),
    problems: checkStudy(study),
  })
}

/** Make an imported part the study's geometry, as the command `command` did. */
const adopt = (
  core: Core,
  command: GeometryImport,
  stepPath: string,
  { index, tessellation }: ImportedGeometry,
  { author, events }: Call,
): Imported => {
  core.assets.store(index.source.sha256, stepPath, tessellation)
  const next = importGeometry(
    core.timeline.present,
    command,
    index,
    author,
    new Date(),
    drawnOf(tessellation),
  )
  core.timeline = commit(core.timeline, next.study)
  core.changed()
  core.emit({ type: "command.applied", entry: next.entry }, events)
  core.emit({ type: "geometry.changed" }, events)
  const report = next.report
  if (report.matched.length + report.ambiguous.length + report.lost.length > 0)
    core.emit({ type: "selection.rematched", report }, events)
  return {
    ...applied(next.entry, []),
    faces: index.faces.length,
    features:
      next.study.geometry.status === "loaded" ? next.study.geometry.geometry.features.length : 0,
    rematch: report,
  }
}

export const importPart = (core: Core, command: GeometryImport, call: Call) => {
  const stepPath = resolveRead(core, command.path)
  return startJob(core, {
    kind: "import",
    key: stepPath,
    call,
    work: async (): Promise<Outcome<Imported>> => {
      const imported = await attempt(
        core.platform.mesher.importPart(stepPath, await core.scratch("import")),
      )
      if (Result.isFailure(imported)) return Result.fail(imported.failure)
      return Result.succeed(adopt(core, command, stepPath, imported.success, call))
    },
  })
}

/** geometry.heal's default tolerance, as a fraction of the part's diagonal. */
const HEAL_TOLERANCE_FRACTION = 1e-4

/**
 * geometry.heal: write "<name>.healed.step" next to the study, import it in place of the part
 * (selections re-match as on any re-import), and record what healing changed in its report.
 */
export const healPart = (
  core: Core,
  command: GeometryHeal,
  call: Call,
): Outcome<Healed> | Promise<Outcome<Healed>> => {
  const study = core.timeline.present
  if (study.geometry.status !== "loaded") return Result.fail(noPart())
  const paths = core.platform.path
  const source = core.assets.of(study)?.stepPath ?? resolveRead(core, study.geometry.source.path)
  const name = paths.basename(source).replace(/\.(step|stp)$/i, "")
  const target = resolveWrite(core, `${name.replace(/\.healed$/, "")}.healed.step`, call.author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  const outPath = target.success
  const tolerance =
    command.tolerance?.value ?? HEAL_TOLERANCE_FRACTION * study.geometry.geometry.diagonal
  return startJob(core, {
    kind: "import",
    key: outPath,
    call,
    work: async (): Promise<Outcome<Healed>> => {
      const repair = await attempt(core.platform.mesher.healPart(source, outPath, tolerance))
      if (Result.isFailure(repair)) return Result.fail(repair.failure)
      const imported = await attempt(
        core.platform.mesher.importPart(outPath, await core.scratch("import")),
      )
      if (Result.isFailure(imported)) return Result.fail(imported.failure)
      const { index } = imported.success
      const report = index.report ?? EMPTY_REPORT
      const withRepair = {
        ...imported.success,
        index: { ...index, report: { ...report, repairs: [...report.repairs, repair.success] } },
      }
      const done = adopt(core, { cmd: "geometry.import", path: outPath }, outPath, withRepair, call)
      return Result.succeed({ ...done, path: outPath, repair: repair.success })
    },
  })
}

/** How far a history.undo or history.redo moves. */
const moveOf = (command: HistoryUndo | HistoryRedo): TimelineMove =>
  command.to === undefined ? { steps: command.steps ?? 1 } : { to: command.to }

export const moveHistory = (
  core: Core,
  command: HistoryUndo | HistoryRedo,
  { events }: Call,
): Outcome<HistoryMove> => {
  const direction = command.cmd === "history.undo" ? "undo" : "redo"
  const before = core.timeline.present
  const moved =
    direction === "undo"
      ? undoMove(core.timeline, moveOf(command))
      : redoMove(core.timeline, moveOf(command))
  return Result.map(moved, ({ timeline: next, entries }) => {
    core.timeline = next
    core.changed()
    // One event however many changes moved: clients re-read the snapshot once.
    core.emit({ type: "study.changed", reason: direction }, events)
    if (before.geometry !== next.present.geometry) core.emit({ type: "geometry.changed" }, events)
    const last = entries.at(-1)
    return {
      entries: entries.map(historySnapshot),
      entry: last === undefined ? null : historySnapshot(last),
      sentence: last === undefined ? null : describeEntry(last),
      canUndo: next.past.length > 0,
      canRedo: next.future.length > 0,
    }
  })
}
