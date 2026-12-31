import {
  type Command,
  type CommandName,
  type CommandValue,
  type HumanOnlyCommandName,
  type LoadpathError,
  allowedDuringJob,
  findMaterials,
  prerequisiteError,
} from "@loadpath/contracts"
import { checkAgainst, queryGeometry, standardsProblems } from "@loadpath/study"
import { Result } from "effect"
import {
  type Connections,
  looked,
  nowhere,
  pauseAgents,
  probeWhere,
  problemFaces,
  queryFaces,
} from "./agents.ts"
import { convergeStudy, meshProblems, runStudy, sweepStudy } from "./analysis.ts"
import { meshStudy } from "./mesh.ts"
import { compareWith } from "./compare.ts"
import { exportResults } from "./export.ts"
import { draftIssue } from "./diagnostics.ts"
import { setFollow } from "./follow.ts"
import { copyStudy, openStudy, saveStudy } from "./files.ts"
import { openSample } from "./samples.ts"
import { busyError, cancelJob } from "./jobs.ts"
import { noUpdates } from "./app-host.ts"
import { changeMarkups, listMarkups } from "./markups.ts"
import { personOnly } from "./person-only.ts"
import { noTabs } from "./tab-list.ts"
import { acceptProposal, rejectProposal } from "./proposals.ts"
import { exportReport, listResults, renderResults, summary } from "./report.ts"
import { currentResults } from "./results-now.ts"
import { useStandards } from "./standards.ts"
import { applyBatch, healPart, importPart, moveHistory, mutate } from "./setup.ts"
import type { Call, Core, Outcome, PersonCall } from "./state.ts"
import {
  type Viewers,
  focusView,
  pinProbe,
  placeList,
  placeRender,
  probeSpot,
  selectInView,
  setView,
  spotWords,
} from "./view.ts"

/*
 * One handler per command, in a table keyed by every command name: a missing command does not
 * compile, and each handler's answer is typed by the value schema contracts publishes for it.
 */

type CommandOf<K extends CommandName> = Extract<Command, { readonly cmd: K }>

type Answer<K extends CommandName> = Outcome<CommandValue<K>> | Promise<Outcome<CommandValue<K>>>

/** A command only a person may send is handled with a person's call, so its handler can say who. */
type CallOf<K extends CommandName> = K extends HumanOnlyCommandName ? PersonCall : Call

type Handler<K extends CommandName> = (command: CommandOf<K>, call: CallOf<K>) => Answer<K>

export type Handlers = { readonly [K in CommandName]: Handler<K> }

const noGeometry = (): LoadpathError => prerequisiteError("part", "there is nothing to query")

export const handlers = (core: Core, connections: Connections, viewers: Viewers): Handlers => {
  return {
    "geometry.import": (c, call) => importPart(core, c, call),
    "geometry.heal": (c, call) => healPart(core, c, call),
    // The library is the same for every study, so a search answers with or without a part.
    "material.search": (c, call) =>
      looked(core, c.cmd, call, Result.succeed(findMaterials(c)), nowhere),
    "study.new": (c, call) => mutate(core, c, call),
    "selection.name": (c, call) => mutate(core, c, call),
    "selection.remove": (c, call) => mutate(core, c, call),
    "selection.confirm": (c, call) => mutate(core, c, call),
    "material.assign": (c, call) => mutate(core, c, call),
    "support.add": (c, call) => mutate(core, c, call),
    "load.add": (c, call) => mutate(core, c, call),
    "mesh.set": (c, call) => mutate(core, c, call),
    "mesh.refine": (c, call) => mutate(core, c, call),
    "study.set": (c, call) => mutate(core, c, call),
    "study.goal": (c, call) => mutate(core, c, call),
    "item.update": (c, call) => mutate(core, c, call),
    "item.remove": (c, call) => mutate(core, c, call),
    "item.suppress": (c, call) => mutate(core, c, call),
    "contact.set": (c, call) => mutate(core, c, call),
    "connector.add": (c, call) => mutate(core, c, call),
    "thermal.add": (c, call) => mutate(core, c, call),
    "shell.set": (c, call) => mutate(core, c, call),
    "beam.set": (c, call) => mutate(core, c, call),
    "body.idealise": (c, call) => mutate(core, c, call),
    "study.apply": (c, call) => applyBatch(core, c, call),
    "geometry.query": (c, call) => {
      const study = core.timeline.present
      if (study.geometry.status !== "loaded") return Result.fail(noGeometry())
      const result = queryGeometry(c.target, {
        geometry: study.geometry.geometry,
        selections: study.selections,
      })
      return looked(core, c.cmd, call, result, (r) => queryFaces(r, c.target !== undefined))
    },
    "study.check": (c, call) => {
      const study = core.timeline.present
      const checked = Result.map(checkAgainst(study, c.expect), (found) => ({
        ...found,
        problems: [
          ...found.problems,
          ...meshProblems(core, study),
          ...standardsProblems(study, core.standards),
        ],
      }))
      return looked(core, c.cmd, call, checked, (found) => problemFaces(found.problems))
    },
    "study.run": (c, call) => runStudy(core, c, call),
    "mesh.generate": (_c, call) => meshStudy(core, call),
    "results.summary": async (c, call) => looked(core, c.cmd, call, await summary(core), nowhere),
    "results.probe": (c, call) =>
      looked(
        core,
        c.cmd,
        call,
        pinProbe(core, viewers, c.pin, call, probeSpot(core, c)),
        probeWhere(spotWords(c.at)),
      ),
    "results.render": (c, call) =>
      looked(
        core,
        c.cmd,
        call,
        Result.flatMap(placeRender(core, c), (r) => renderResults(core, r)),
        nowhere,
      ),
    "results.list": (c, call) =>
      looked(
        core,
        c.cmd,
        call,
        Result.flatMap(placeList(core, c), (l) => listResults(core, l)),
        nowhere,
      ),
    "results.compare": (c, call) =>
      looked(
        core,
        c.cmd,
        call,
        Result.flatMap(currentResults(core), (r) => compareWith(core, r)),
        nowhere,
      ),
    "results.export": (c, call) => exportResults(core, c, call),
    "study.sweep": (c, call) => sweepStudy(core, c, call),
    "study.converge": (c, call) => convergeStudy(core, c, call),
    "report.export": (c, call) => exportReport(core, viewers, c, call),
    "study.save": (c, call) => saveStudy(core, c, call),
    "study.open": (c, call) => openStudy(core, c, call),
    "study.copy": (c, call) => copyStudy(core, c, call),
    "study.sample": (c, call) => openSample(core, c, call),
    "history.undo": (c, call) => moveHistory(core, c, call),
    "history.redo": (c, call) => moveHistory(core, c, call),
    "agents.pause": (c, call) => pauseAgents(core, connections, c.paused, call),
    "standards.use": (c, call) => useStandards(core, c, call),
    "study.cancel": (_c, call) => cancelJob(core, call.author),
    "study.follow": (c, call) => setFollow(core, c, call),
    "view.focus": (c, call) => focusView(core, viewers, c, call),
    "view.set": (c, call) => setView(core, viewers, c, call),
    "selection.set": (c, call) => selectInView(core, viewers, c, call),
    "diagnostics.report": (c, call) => draftIssue(core, c, call),
    "markup.add": (c, call) => changeMarkups(core, c, call),
    "markup.list": (c, call) => looked(core, c.cmd, call, listMarkups(core), nowhere),
    "markup.reply": (c, call) => changeMarkups(core, c, call),
    "markup.resolve": (c, call) => changeMarkups(core, c, call),
    "markup.reject": (c, call) => changeMarkups(core, c, call),
    "markup.reopen": (c, call) => changeMarkups(core, c, call),
    "proposal.accept": (c, call) => acceptProposal(core, c, call),
    "proposal.reject": (c, call) => rejectProposal(core, c, call),
    // Tabs belong to the workspace, which answers these before a session sees them.
    "tab.list": (c) => Result.fail(noTabs(c.cmd)),
    "tab.open": (c) => Result.fail(noTabs(c.cmd)),
    "tab.switch": (c) => Result.fail(noTabs(c.cmd)),
    "tab.close": (c) => Result.fail(noTabs(c.cmd)),
    "tab.reopen": (c) => Result.fail(noTabs(c.cmd)),
    "tab.move": (c) => Result.fail(noTabs(c.cmd)),
    "project.list": (c) => Result.fail(noTabs(c.cmd)),
    "project.open": (c) => Result.fail(noTabs(c.cmd)),
    "project.create": (c) => Result.fail(noTabs(c.cmd)),
    "project.rename": (c) => Result.fail(noTabs(c.cmd)),
    "project.duplicate": (c) => Result.fail(noTabs(c.cmd)),
    "project.delete": (c) => Result.fail(noTabs(c.cmd)),
    // So does the app's update, when an app holds the workspace.
    "app.update": () => Result.fail(noUpdates()),
  }
}

/**
 * Answer one decoded command. While a job runs, only commands that neither change the study nor
 * start a job answer; a job command identical to the running one attaches to it instead.
 */
export const dispatch = (
  table: Handlers,
  core: Core,
  command: Command,
  call: Call,
): Promise<Outcome> | Outcome => {
  // Commands only a person may send are refused here, for every one of them, before any handler.
  const no = personOnly(command.cmd, call.author)
  if (no !== null) return Result.fail(no)
  const job = core.job
  const attaches =
    command.cmd === "study.run" || command.cmd === "study.sweep" || command.cmd === "study.converge"
  if (job.state === "busy" && !allowedDuringJob(command.cmd) && !attaches)
    return Result.fail(busyError(job))
  // The table is keyed by command name, so this handler takes this command.
  const run = <K extends CommandName>(
    c: CommandOf<K> & { readonly cmd: K },
    by: CallOf<K>,
  ): Answer<K> => table[c.cmd](c, by)
  return run(command, call)
}
