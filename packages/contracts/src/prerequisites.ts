import type { CommandJson, CommandName } from "./commands"
import { type LoadpathErrorOf, loadpathError } from "./errors"
import { commandText } from "./fix"

/*
 * The earlier steps a command can be refused for, declared once. The agent's error and the app's
 * greyed-out button both say what is missing from here, in plain words. The agent is then given the
 * command that supplies it, and a person what to do ("No load yet. Add one first."). A command's list is in
 * COMMAND_PREREQUISITES, which must name every command, so a new one says what it needs before it
 * compiles; apps/server/test/prerequisites.test.ts refuses each one for each step it lists and
 * fails when a command is refused for a step it does not list.
 */

/** The steps, in the order a study is set up and run. */
export const PREREQUISITES = [
  "part",
  "material",
  "support",
  "load",
  "results",
  "freshResults",
  "earlierRun",
] as const
export type Prerequisite = (typeof PREREQUISITES)[number]

interface PrerequisiteInfo {
  /** What is missing, as a sentence without its full stop: "No load yet". */
  readonly missing: string
  /** How the command supplies it, before the command: "Add one with". */
  readonly supplyWith: string
  /** What a person does about it: no command name. */
  readonly person: string
  /** The command that supplies it, as an agent would send it. */
  readonly supply: CommandJson
}

const INFO: { readonly [P in Prerequisite]: PrerequisiteInfo } = {
  part: {
    missing: "No part yet",
    supplyWith: "Import one with",
    person: "Import one first.",
    supply: { cmd: "geometry.import", path: "part.step" },
  },
  material: {
    missing: "No material yet",
    supplyWith: "Assign one with",
    person: "Assign one first.",
    supply: { cmd: "material.assign", material: "al-6061-t6" },
  },
  support: {
    missing: "No support yet",
    supplyWith: "Add one with",
    person: "Add one first.",
    supply: { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } },
  },
  load: {
    missing: "No load yet",
    supplyWith: "Add one with",
    person: "Add one first.",
    supply: { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  },
  results: {
    missing: "No results yet",
    supplyWith: "Run the study with",
    person: "Run the study first.",
    supply: { cmd: "study.run" },
  },
  freshResults: {
    missing: "The results are out of date: the study changed after the last run",
    supplyWith: "Run it again with",
    person: "Run it again.",
    supply: { cmd: "study.run" },
  },
  earlierRun: {
    missing:
      "No earlier run yet: Loadpath keeps the run before the last one once the study has been run twice",
    supplyWith: "Change the study and run it again with",
    person: "Change the study and run it again.",
    supply: { cmd: "study.run" },
  },
}

/** The command that supplies `p`: "load.add". */
export const supplyingCommand = (p: Prerequisite): CommandName => INFO[p].supply.cmd

/** What is missing, the words every refusal for `p` starts with: "No load yet". */
export const missingWords = (p: Prerequisite): string => INFO[p].missing

/** The app's reason, for a greyed-out button or a problem: "No load yet. Add one first." */
export const prerequisiteReason = (p: Prerequisite): string =>
  `${INFO[p].missing}. ${INFO[p].person}`

/** The agent's fix: the supplying command as it sends it. */
export const prerequisiteFix = (p: Prerequisite): string =>
  `${INFO[p].supplyWith} ${commandText(INFO[p].supply)}.`

/** The error code a refusal for `p` carries; the missing items are pre-solve problems of a run. */
const CODES = {
  part: "NoGeometry",
  material: "CheckFailed",
  support: "CheckFailed",
  load: "CheckFailed",
  results: "NoResults",
  freshResults: "ResultsStale",
  earlierRun: "NoResults",
} as const

/** A refusal for `p`, with what the command could not do: "No part yet, so there is nothing to mesh." */
export const prerequisiteError = <P extends "part" | "results" | "freshResults" | "earlierRun">(
  p: P,
  so?: string,
): LoadpathErrorOf<(typeof CODES)[P]> =>
  loadpathError(
    CODES[p],
    so === undefined ? `${INFO[p].missing}.` : `${INFO[p].missing}, so ${so}.`,
    prerequisiteFix(p),
  )

const none: readonly Prerequisite[] = []
const PART: readonly Prerequisite[] = ["part"]
const RESULTS: readonly Prerequisite[] = ["results", "freshResults"]
const RUN: readonly Prerequisite[] = ["part", "material", "support", "load"]

/** What each command can be refused for. Every command is listed, most with nothing. */
export const COMMAND_PREREQUISITES: { readonly [K in CommandName]: readonly Prerequisite[] } = {
  "geometry.import": none,
  "selection.name": PART,
  "selection.remove": none,
  "selection.confirm": PART,
  "study.new": none,
  "material.assign": none,
  "support.add": PART,
  "load.add": PART,
  "mesh.set": none,
  "mesh.refine": PART,
  "study.set": none,
  "study.goal": none,
  "item.update": none,
  "item.remove": none,
  "item.suppress": none,
  "contact.set": PART,
  "connector.add": PART,
  "thermal.add": PART,
  "shell.set": PART,
  "beam.set": PART,
  "body.idealise": PART,
  "geometry.query": PART,
  "material.search": none,
  "study.check": none,
  "study.run": RUN,
  "mesh.generate": PART,
  "results.summary": RESULTS,
  "results.probe": RESULTS,
  "results.render": ["part", ...RESULTS, "earlierRun"],
  "results.list": RESULTS,
  "results.compare": [...RESULTS, "earlierRun"],
  "results.export": RESULTS,
  "study.sweep": RUN,
  "study.converge": [...RUN, ...RESULTS],
  "report.export": RESULTS,
  "study.save": none,
  "geometry.heal": PART,
  "study.open": none,
  "study.copy": none,
  "study.sample": none,
  "history.undo": none,
  "history.redo": none,
  "agents.pause": none,
  "standards.use": none,
  "study.cancel": none,
  "study.follow": none,
  "study.apply": none,
  "proposal.accept": none,
  "proposal.reject": none,
  "view.focus": ["part", ...RESULTS],
  "view.set": RESULTS,
  "selection.set": PART,
  "markup.add": ["part", ...RESULTS],
  "markup.list": none,
  "markup.reply": none,
  "markup.resolve": none,
  "markup.reject": none,
  "markup.reopen": none,
  "diagnostics.report": none,
  "tab.list": none,
  "tab.open": none,
  "tab.switch": none,
  "tab.close": none,
  "tab.reopen": none,
  "tab.move": none,
  "project.list": none,
  "project.open": none,
  "project.create": none,
  "project.rename": none,
  "project.duplicate": none,
  "project.delete": none,
  "app.update": none,
}

/** Which of the setup's steps are there: what the app's snapshot and the session both know. */
export type PrerequisitesMet = { readonly [P in Prerequisite]: boolean }

/** The first step `name` needs that is missing, or null when it can run. */
export const firstMissing = (name: CommandName, met: PrerequisitesMet): Prerequisite | null =>
  COMMAND_PREREQUISITES[name].find((p) => !met[p]) ?? null
