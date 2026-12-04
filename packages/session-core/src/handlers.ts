import {
  commandText,
  type Command,
  type CommandName,
  type CommandValue,
  type LoadpathError,
  allowedDuringJob,
  loadpathError,
} from "@loadpath/contracts"
import { checkAgainst, queryGeometry } from "@loadpath/study"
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
import { runStudy, sweepStudy } from "./analysis.ts"
import { openStudy, saveStudy } from "./files.ts"
import { busyError, cancelJob } from "./jobs.ts"
import { exportReport, renderResults, summary } from "./report.ts"
import { applyBatch, healPart, importPart, moveHistory, mutate } from "./setup.ts"
import type { Call, Core, Outcome } from "./state.ts"
import {
  type Viewers,
  focusView,
  pinProbe,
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

export type Handler<K extends CommandName> = (command: CommandOf<K>, call: Call) => Answer<K>

export type Handlers = { readonly [K in CommandName]: Handler<K> }

const noGeometry = (): LoadpathError =>
  loadpathError(
    "NoGeometry",
    "There is no geometry to query.",
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

export const handlers = (core: Core, connections: Connections, viewers: Viewers): Handlers => {
  return {
    "geometry.import": (c, call) => importPart(core, c, call),
    "geometry.heal": (c, call) => healPart(core, c, call),
    "study.new": (c, call) => mutate(core, c, call),
    "selection.name": (c, call) => mutate(core, c, call),
    "selection.remove": (c, call) => mutate(core, c, call),
    "material.assign": (c, call) => mutate(core, c, call),
    "support.add": (c, call) => mutate(core, c, call),
    "load.add": (c, call) => mutate(core, c, call),
    "mesh.set": (c, call) => mutate(core, c, call),
    "mesh.refine": (c, call) => mutate(core, c, call),
    "study.set": (c, call) => mutate(core, c, call),
    "item.update": (c, call) => mutate(core, c, call),
    "item.remove": (c, call) => mutate(core, c, call),
    "item.suppress": (c, call) => mutate(core, c, call),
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
    "study.check": (c, call) =>
      looked(core, c.cmd, call, checkAgainst(core.timeline.present, c.expect), (checked) =>
        problemFaces(checked.problems),
      ),
    "study.run": (_c, call) => runStudy(core, call),
    "results.summary": async (c, call) => looked(core, c.cmd, call, await summary(core), nowhere),
    "results.probe": (c, call) =>
      looked(
        core,
        c.cmd,
        call,
        pinProbe(core, viewers, c.pin, call, probeSpot(core, c)),
        probeWhere(spotWords(c.at)),
      ),
    "results.render": (c, call) => looked(core, c.cmd, call, renderResults(core, c), nowhere),
    "study.sweep": (c, call) => sweepStudy(core, c, call),
    "report.export": (c, call) => exportReport(core, viewers, c, call),
    "study.save": (c, call) => saveStudy(core, c, call),
    "study.open": (c, call) => openStudy(core, c, call),
    "history.undo": (c, call) => moveHistory(core, c, call),
    "history.redo": (c, call) => moveHistory(core, c, call),
    "agents.pause": (c, call) => pauseAgents(core, connections, c.paused, call),
    "study.cancel": (_c, call) => cancelJob(core, call.author),
    "view.focus": (c, call) => focusView(core, viewers, c, call),
    "view.set": (c, call) => setView(core, viewers, c, call),
    "selection.set": (c, call) => selectInView(core, viewers, c, call),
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
  const job = core.job
  const attaches = command.cmd === "study.run" || command.cmd === "study.sweep"
  if (job.state === "busy" && !allowedDuringJob(command.cmd) && !attaches)
    return Result.fail(busyError(job))
  // The table is keyed by command name, so this handler takes this command.
  const handler = table[command.cmd] as (command: Command, call: Call) => Answer<CommandName>
  return handler(command, call)
}
