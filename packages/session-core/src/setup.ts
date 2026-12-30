import {
  type GeometryHeal,
  type GeometryImport,
  type Healed,
  type HistoryMove,
  type HistoryRedo,
  type HistoryUndo,
  type Imported,
  type LoadpathError,
  type SetupCommand,
  type StudyApplied,
  type StudyApply,
  isPerson,
  loadpathError,
  stepError,
  ImportedSchema,
  HealedSchema,
  prerequisiteError,
} from "@loadpath/contracts"
import {
  type HistoryMove as TimelineMove,
  type Study,
  applyCommand,
  applyCommands,
  commit,
  connectionsFound,
  describeEntry,
  historySnapshot,
  importGeometry,
  nextRedo,
  nextUndo,
  partUnits,
  redoMove,
  undoMove,
} from "@loadpath/study"
import { Result, Schema } from "effect"
import { appliedStep, batchApplied } from "./applied.ts"
import { startJob } from "./jobs.ts"
import { moveTo } from "./present.ts"
import { propose } from "./proposals.ts"
import { agentRead, resolveRead, resolveWrite } from "./paths.ts"
import { type ImportedGeometry, drawnOf } from "./services.ts"
import { type Call, type Core, type Outcome, attempt } from "./state.ts"

/*
 * Commands that change the setup: one setup command, a batch of them (study.apply), a geometry
 * import, and moves through history.
 */

const noPart = () => prerequisiteError("part", "there is nothing to heal")

/** The report of an index the mesher made without one (a test's stand-in mesher). */
const EMPTY_REPORT = {
  closed: true,
  repairs: [],
  issues: [],
  counts: {},
  limits: { tinyEdge: 0, sliverWidth: 0, gap: 0 },
  joined: [],
} as const

export const mutate = (core: Core, command: SetupCommand, { author, events }: Call) =>
  Result.map(applyCommand(core.timeline.present, command, author), ({ study, entry, created }) => {
    moveTo(core, commit(core.timeline, study))
    core.changed()
    core.emit({ type: "command.applied", entry }, events)
    return appliedStep(entry, created)
  })

/**
 * study.apply: fold the commands over the study in memory, then commit once (one undo step), or
 * on any failure change nothing and name the failing command. A dry run commits nothing; a
 * proposal commits nothing and waits for the person (proposals.ts).
 */
export const applyBatch = (core: Core, command: StudyApply, call: Call): Outcome<StudyApplied> => {
  const folded = applyCommands(core.timeline.present, command.commands, call.author)
  if (Result.isFailure(folded)) {
    const { index, error } = folded.failure
    return Result.fail(stepError(error, index, command.commands[index]?.cmd ?? "?"))
  }
  const batch = folded.success
  if (command.propose === true) {
    const proposal = propose(core, command.commands, batch, call)
    return Result.succeed(batchApplied(batch, command.commands, { dryRun: true, proposal }))
  }
  const dryRun = command.dryRun ?? false
  if (!dryRun) {
    moveTo(core, commit(core.timeline, batch.study))
    core.changed()
    for (const step of batch.steps)
      core.emit({ type: "command.applied", entry: step.entry }, call.events)
  }
  return Result.succeed(batchApplied(batch, command.commands, { dryRun }))
}

/** An import committed: its answer, and the study it committed (read before any later await). */
export interface Adopted {
  readonly imported: Imported
  readonly study: Study
}

/** Make an imported part the study's geometry, as the command `command` did. */
const adopt = (
  core: Core,
  command: GeometryImport,
  stepPath: string,
  { index, tessellation }: ImportedGeometry,
  { author, events }: Call,
): Adopted => {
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
  const imported: Imported = {
    ...appliedStep(next.entry, []),
    faces: index.faces.length,
    features:
      next.study.geometry.status === "loaded" ? next.study.geometry.geometry.features.length : 0,
    rematch: report,
    declaredUnit: index.source.declaredUnit ?? null,
    ...connectionsFound(next.study),
  }
  return { imported, study: next.study }
}

/** Import the part at `stepPath` (absolute) as `command` asks, inside a job already running. */
export const importAt = async (
  core: Core,
  command: GeometryImport,
  stepPath: string,
  call: Call,
): Promise<Outcome<Adopted>> => {
  const imported = await attempt(
    core.platform.mesher.importPart(stepPath, await core.scratch("import"), command.units),
  )
  if (Result.isFailure(imported)) return Result.fail(imported.failure)
  return Result.succeed(adopt(core, command, stepPath, imported.success, call))
}

export const importPart = (core: Core, command: GeometryImport, call: Call) => {
  const stepPath = resolveRead(core, command.path)
  return startJob(core, {
    kind: "import",
    key: stepPath,
    answers: Schema.is(ImportedSchema),
    call,
    work: async (): Promise<Outcome<Imported>> => {
      // Checked in the job, so the import is Busy for others from the moment it is asked for.
      const allowed = await agentRead(core, command.path, call.author)
      if (Result.isFailure(allowed)) return Result.fail(allowed.failure)
      return Result.map(await importAt(core, command, stepPath, call), (a) => a.imported)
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
  const outPath = resolveRead(core, `${name.replace(/\.healed$/, "")}.healed.step`)
  const tolerance =
    command.tolerance?.value ?? HEAL_TOLERANCE_FRACTION * study.geometry.geometry.diagonal
  return startJob(core, {
    kind: "import",
    key: outPath,
    answers: Schema.is(HealedSchema),
    call,
    work: async (): Promise<Outcome<Healed>> => {
      const target = await resolveWrite(core, outPath, call.author)
      if (Result.isFailure(target)) return Result.fail(target.failure)
      const repair = await attempt(
        core.platform.mesher.healPart(source, outPath, tolerance, partUnits(study)),
      )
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
      const done = adopt(
        core,
        { cmd: "geometry.import", path: outPath },
        outPath,
        withRepair,
        call,
      ).imported
      return Result.succeed({ ...done, path: outPath, repair: repair.success })
    },
  })
}

/** Why someone who is not a person may not redo a change a person approved: it was taken back. */
const approvalTakenBack = (): LoadpathError =>
  loadpathError(
    "InvalidCommand",
    "A person approved this change and it was undone since, so only a person can redo it.",
    "Propose the change again (study.apply with propose), or ask the user to redo it in the Loadpath window.",
  )

/** How far a history.undo or history.redo moves. */
const moveOf = (command: HistoryUndo | HistoryRedo): TimelineMove =>
  command.to === undefined ? { steps: command.steps ?? 1 } : { to: command.to }

export const moveHistory = (
  core: Core,
  command: HistoryUndo | HistoryRedo,
  { author, events }: Call,
): Outcome<HistoryMove> => {
  const direction = command.cmd === "history.undo" ? "undo" : "redo"
  const before = core.timeline.present
  const moved =
    direction === "undo"
      ? undoMove(core.timeline, moveOf(command))
      : redoMove(core.timeline, moveOf(command))
  // Redoing it would put the person's approval back without them.
  if (
    direction === "redo" &&
    !isPerson(author) &&
    Result.isSuccess(moved) &&
    moved.success.entries.some((e) => e.approvedBy !== undefined)
  )
    return Result.fail(approvalTakenBack())
  return Result.map(moved, ({ timeline: next, entries }) => {
    moveTo(core, next)
    core.changed()
    // One event however many changes moved: clients re-read the snapshot once, and say who
    // moved which changes ("You undid Claude's change: added force 500 N on …").
    core.emit({ type: "study.changed", reason: direction, by: author, entries }, events)
    if (before.geometry !== next.present.geometry) core.emit({ type: "geometry.changed" }, events)
    const last = entries.at(-1)
    return {
      entries: entries.map(historySnapshot),
      entry: last === undefined ? null : historySnapshot(last),
      sentence: last === undefined ? null : describeEntry(last),
      canUndo: next.past.length > 0,
      canRedo: next.future.length > 0,
      undoNext: nextUndo(next)?.map(historySnapshot) ?? null,
      redoNext: nextRedo(next)?.map(historySnapshot) ?? null,
    }
  })
}
