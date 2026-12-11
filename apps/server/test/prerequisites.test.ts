import {
  COMMAND_PREREQUISITES,
  type CommandName,
  type LoadpathErrorReply,
  type Prerequisite,
  type ProblemCode,
  commandCatalog,
  isMutatingCommandName,
  missingWords,
  supplyingCommand,
} from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import { type Session } from "../src/index.ts"
import { example, maya, newSession, ok, problemsIn } from "./helpers.ts"

// Generated from the registry (@loadpath/contracts COMMAND_PREREQUISITES): every command's catalog
// examples run against a study at each stage of its setup. A refusal because an earlier step is
// missing must name that step in plain words and the command that supplies it, and the command
// must list the step, so a new command can't be refused for a missing step without saying how to
// supply it. The app's greyed-out buttons give the same reason (apps/web/test/commands.test.ts).

/** Commands that leave this study or the session (a new study or a copy, tabs, projects, the app): not run. */
const ELSEWHERE = new Set<CommandName>([
  "geometry.import",
  "study.new",
  "study.open",
  "study.copy",
  "study.sample",
  "study.apply",
  "study.cancel",
  "study.sweep",
  "study.converge",
  "history.undo",
  "history.redo",
  "agents.pause",
  "proposal.accept",
  "proposal.reject",
  "tab.list",
  "tab.open",
  "tab.switch",
  "tab.close",
  "tab.reopen",
  "tab.move",
  "project.list",
  "project.open",
  "project.create",
  "project.rename",
  "project.duplicate",
  "project.delete",
  "app.update",
])

/** The setup, step by step: after the first n steps, the study has the first n prerequisites. */
const SETUP: readonly (readonly unknown[])[] = [
  [{ cmd: "geometry.import", path: example("l-bracket") }],
  [{ cmd: "material.assign", material: "al-6061-t6" }],
  [
    {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "hole", normal: "+Z" } },
    },
    { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  ],
  [{ cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" }],
]

/** How many setup steps come before each item a run needs. */
const SETUP_STEPS: Partial<Record<Prerequisite, number>> = {
  part: 0,
  material: 1,
  support: 2,
  load: 3,
}

/** A study whose first missing step is `p`: every step before it there, `p` not. */
const studyMissing = async (p: Prerequisite): Promise<Session> => {
  const session = newSession()
  const upTo = SETUP_STEPS[p] ?? SETUP.length
  for (const step of SETUP.slice(0, upTo).flat()) await ok(session, step)
  if (p === "freshResults" || p === "earlierRun") await ok(session, { cmd: "study.run" })
  if (p === "freshResults") await ok(session, { cmd: "mesh.set", size: "5 mm" })
  return session
}

/** The steps a refusal says are missing, from its code (and a run's pre-solve problems). */
const refusedFor = (error: LoadpathErrorReply): Prerequisite[] => {
  if (error.code === "NoGeometry") return ["part"]
  if (error.code === "NoResults")
    return error.message.startsWith(missingWords("earlierRun")) ? ["earlierRun"] : ["results"]
  if (error.code === "ResultsStale") return ["freshResults"]
  if (error.code !== "CheckFailed") return []
  const codes = new Set(problemsIn(error).map((x) => x.code))
  const by: readonly (readonly [ProblemCode, Prerequisite])[] = [
    ["NoGeometry", "part"],
    ["NoMaterial", "material"],
    ["NoSupports", "support"],
    ["NoLoads", "load"],
  ]
  return by.flatMap(([code, p]) => (codes.has(code) ? [p] : []))
}

/** Reads before changes. */
const order = (name: CommandName) => (isMutatingCommandName(name) ? 1 : 0)

/** What each command's examples answered at each stage: an error, or null when it ran. */
type Answers = Map<Prerequisite, Map<CommandName, readonly (LoadpathErrorReply | null)[]>>
const answers: Answers = new Map()

const STAGES: readonly Prerequisite[] = [
  "part",
  "material",
  "support",
  "load",
  "results",
  "freshResults",
  "earlierRun",
]

beforeAll(async () => {
  for (const stage of STAGES) {
    const session = await studyMissing(stage)
    const byCommand = new Map<CommandName, (LoadpathErrorReply | null)[]>()
    // Reads first, then changes, each taken back so the next command sees the same stage.
    const specs = commandCatalog
      .filter((s) => !ELSEWHERE.has(s.name) && s.name !== "study.run")
      .toSorted((a, b) => order(a.name) - order(b.name))
    for (const spec of specs) {
      const replies: (LoadpathErrorReply | null)[] = []
      for (const command of spec.examples) {
        const before = session.snapshot().history.length
        const r = await session.execute(command, maya)
        replies.push(r.ok ? null : r.error)
        const after = session.snapshot()
        if (after.history.length > before && after.canUndo)
          await ok(session, { cmd: "history.undo" })
      }
      byCommand.set(spec.name, replies)
    }
    // The run supplies results, so it runs alone, on a study of its own at this stage.
    const run = await (await studyMissing(stage)).execute({ cmd: "study.run" }, maya)
    byCommand.set("study.run", [run.ok ? null : run.error])
    answers.set(stage, byCommand)
  }
}, 900_000)

describe("a command refused for a missing step", () => {
  it("names the step in plain words and the command that supplies it", () => {
    const wrong = [...answers].flatMap(([stage, byCommand]) =>
      [...byCommand].flatMap(([name, replies]) =>
        replies.flatMap((error) => {
          if (error === null) return []
          const texts =
            error.code === "CheckFailed"
              ? problemsIn(error).map((x) => `${x.message} ${x.fix}`)
              : [`${error.message} ${error.fix}`]
          return refusedFor(error).flatMap((p) =>
            texts.some((t) => t.includes(missingWords(p)) && t.includes(supplyingCommand(p)))
              ? []
              : [
                  `${name} at stage ${stage}: "${error.message}" / "${error.fix}" does not say ${p}`,
                ],
          )
        }),
      ),
    )
    expect(wrong).toEqual([])
  })

  it("lists that step among its prerequisites", () => {
    const unlisted = [...answers].flatMap(([stage, byCommand]) =>
      [...byCommand].flatMap(([name, replies]) =>
        replies.flatMap((error) =>
          error === null
            ? []
            : refusedFor(error)
                .filter((p) => !COMMAND_PREREQUISITES[name].includes(p))
                .map(
                  (p) =>
                    `${name} was refused for ${p} at stage ${stage} ("${error.message}"), but does not list it`,
                ),
        ),
      ),
    )
    expect(unlisted).toEqual([])
  })

  it("is refused at the stage where a step it lists is the first one missing", () => {
    const ran = [...answers].flatMap(([stage, byCommand]) =>
      [...byCommand].flatMap(([name, replies]) =>
        COMMAND_PREREQUISITES[name].includes(stage) && replies.every((error) => error === null)
          ? [`${name} lists ${stage} but every example ran without it`]
          : [],
      ),
    )
    expect(ran).toEqual([])
  })
})
