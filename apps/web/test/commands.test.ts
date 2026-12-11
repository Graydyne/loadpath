import { describe, expect, it } from "vitest"
import {
  DEFAULT_SAMPLE,
  AVAILABLE_LOAD_KINDS,
  SAMPLES,
  SAMPLE_NAMES,
  AVAILABLE_SUPPORT_KINDS,
  type Author,
  firstMissing,
  prerequisiteReason,
  staticResultsOf,
} from "@loadpath/contracts"
import { SAMPLE_LINK_TEXT } from "../scripts/layout-check/actions"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { SERVER_CAPABILITIES } from "../src/client/ws-client"
import {
  COMMAND_SPECS,
  canRun,
  commandById,
  DEFAULT_SAMPLE_COMMAND,
  type CommandId,
  type Ctx,
} from "../src/lib/commands"
import type { StudySnapshot } from "../src/protocol"
import { LOAD_UI, SUPPORT_UI } from "../src/lib/item-kinds"
import { prerequisitesMet } from "../src/lib/prerequisites"

// `runCommand("fixture.advisr")` used to build and then do nothing: ids were plain strings.
describe("command ids", () => {
  it("are checked at compile time", () => {
    // @ts-expect-error: a misspelt id is not a CommandId
    const typo: CommandId = "fixture.advisr"
    const real: CommandId = "fixture.advisor"
    expect(COMMAND_SPECS.some((c) => c.id === typo)).toBe(false)
    expect(commandById(real).label).toBe("Fixtures Advisor")
  })

  it("are unique", () => {
    const ids = COMMAND_SPECS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("offer every fixture and load kind, titled from the kind table", () => {
    for (const k of AVAILABLE_SUPPORT_KINDS)
      expect(commandById(`fixture.${k}`).label).toBe(SUPPORT_UI[k].title)
    for (const k of AVAILABLE_LOAD_KINDS)
      expect(commandById(`load.${k}`).label).toBe(LOAD_UI[k].title)
  })
})

const stubCtx: Ctx = {
  snap: null,
  job: null,
  ui: {} as Ctx["ui"],
  capabilities: SERVER_CAPABILITIES,
  tabs: null,
  exec: () => Promise.reject(new Error("no session")),
  run: () => Promise.reject(new Error("no session")),
  toast: () => undefined,
  app: {
    openFile: () => undefined,
    navigate: () => undefined,
    playAgentDemo: () => undefined,
    openViewMenu: () => undefined,
    closeTab: () => undefined,
    checkForUpdates: null,
  },
}

/** The sample L-bracket, imported and nothing else. */
async function bracket() {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const you: Author = { kind: "human", name: "You" }
  expect((await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

/** The editor and starting pick an advisor opens. */
function advise(id: "fixture.advisor" | "load.advisor", snap: StudySnapshot) {
  const opened: unknown[] = []
  const ui = { openEditor: (...a: unknown[]) => opened.push(a) } as unknown as Ctx["ui"]
  commandById(id).run({ ...stubCtx, snap, ui })
  return opened[0]
}

// The loads advisor used to suggest "hole3" by name, which only the sample bracket has.
describe("the advisors", () => {
  it("fix the sample bracket's bolt holes and load its free hole", async () => {
    const snap = await bracket()
    expect(advise("fixture.advisor", snap)).toMatchObject([
      { kind: "fixture" },
      [{ name: "hole1" }, { name: "hole3" }],
    ])
    expect(advise("load.advisor", snap)).toMatchObject([{ kind: "load" }, [{ name: "hole2" }]])
  })
})

/** The sample bracket, set up and run in the mock session. */
async function ranBracket() {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const you: Author = { kind: "human", name: "You" }
  for (const cmd of [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    { cmd: "study.run" },
  ] as const)
    expect((await c.execute(cmd, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  c.close()
  // The mock solves no volume; a real run's ids are all a section's commands look for.
  const results = r.snapshot.results
  if (results === null) throw new Error("the run has results")
  return {
    ...r.snapshot,
    results: { ...results, volume: {} as NonNullable<typeof results.volume> },
  }
}

describe("a section with one click", () => {
  it("cuts through the weakest spot the verdict names", async () => {
    const snap = await ranBracket()
    const at = staticResultsOf(snap.results.summary)?.peaks.governing?.at
    const cuts: unknown[] = []
    const ui = {
      sectionThrough: (...a: unknown[]) => cuts.push(a),
      plot: "vonMises",
      meshQuality: false,
    } as unknown as Ctx["ui"]
    const ctx = { ...stubCtx, snap, ui }
    expect(canRun(commandById("results.sectionWeakest"), ctx)).toBe(true)
    commandById("results.sectionWeakest").run(ctx)
    expect(at).toBeDefined()
    expect(cuts).toEqual([[at, "the weakest spot"]])
  })

  it("cuts in a selected flat face's plane, named in words, and refuses a hole", async () => {
    const snap = await ranBracket()
    if (snap.geometry.status !== "loaded") throw new Error("a part")
    const flat = snap.geometry.faces.find((f) => f.kind === "plane")
    const hole = snap.geometry.faces.find((f) => f.kind === "cylinder")
    if (flat === undefined || hole === undefined) throw new Error("a flat face and a hole")
    const set: unknown[] = []
    const ui = (selection: string[]) =>
      ({
        selection,
        setClip: (c: unknown) => set.push(c),
        plot: "vonMises",
        meshQuality: false,
      }) as unknown as Ctx["ui"]
    const spec = commandById("results.sectionFace")
    spec.run({ ...stubCtx, snap, ui: ui([flat.id]) })
    expect(set).toHaveLength(1)
    const clip = set[0] as { normal: unknown; through: number[]; label: string }
    expect(clip.normal).toEqual(flat.normal)
    expect(clip.through).toEqual(flat.centroid)
    expect(clip.label).not.toMatch(/\bf\d+\b/)
    expect(spec.disabledReason?.({ ...stubCtx, snap, ui: ui([hole.id]) })).toBe(
      "The selection is not one flat face to take a plane from.",
    )
  })
})

// "or open the sample bracket" sent geometry.import with "l-bracket.step", a path relative to the
// study folder, which only the repo's examples folder held: the packaged app had no such file.
describe("the sample command", () => {
  it("asks the session for the default sample by name, not by a path", async () => {
    const sent: unknown[] = []
    const exec: Ctx["exec"] = (command) => {
      sent.push(command)
      return Promise.resolve({ ok: true } as Awaited<ReturnType<Ctx["exec"]>>)
    }
    commandById(DEFAULT_SAMPLE_COMMAND).run({ ...stubCtx, exec })
    expect(sent).toEqual([{ cmd: "study.sample", name: DEFAULT_SAMPLE }])
  })

  it("opens it in a session whose study folder is empty", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    const you: Author = { kind: "human", name: "You" }
    expect((await c.execute({ cmd: "study.sample", name: "l-bracket" }, you)).ok).toBe(true)
    const r = await c.snapshot()
    c.close()
    expect(r.ok && r.snapshot.geometry.status).toBe("loaded")
  })

  it("is the link the layout check clicks", () => {
    expect(SAMPLE_LINK_TEXT).toBe(`or open the sample ${SAMPLES[DEFAULT_SAMPLE].title}`)
  })

  it("opens each sample's study ready to run in the demo, set up and without problems", async () => {
    const you: Author = { kind: "human", name: "You" }
    for (const name of SAMPLE_NAMES.filter((n) => SAMPLES[n].study !== null)) {
      const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
      expect((await c.execute({ cmd: "study.sample", name }, you)).ok).toBe(true)
      const opened = await c.snapshot()
      if (!opened.ok) throw new Error(opened.error.message)
      expect(opened.snapshot.material).not.toBeNull()
      expect(opened.snapshot.items.map((i) => i.kind).toSorted()).toEqual(["load", "support"])
      expect(opened.snapshot.problems).toEqual([])
      expect((await c.execute({ cmd: "study.run" }, you)).ok).toBe(true)
      const ran = await c.snapshot()
      c.close()
      if (!ran.ok) throw new Error(ran.error.message)
      expect(ran.snapshot.results?.summary.verdict.outcome).toBe("holds")
    }
  })
})

// Saving and the three exports answer later, in work nothing awaited: a failure was an unhandled
// rejection and the person heard nothing.
describe("a command that finishes later", () => {
  it.each(["study.save", "share.viewer", "share.vtu", "share.gif"] as const)(
    "%s tells the person when its work fails",
    async (id) => {
      const told: string[] = []
      const failing: Ctx = {
        ...stubCtx,
        snap: await ranBracket(),
        run: () => Promise.reject(new Error("the connection closed")),
        toast: (m) => told.push(m),
      }
      expect(canRun(commandById(id), failing)).toBe(true)
      commandById(id).run(failing)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(told).toEqual([`${commandById(id).label} failed: the connection closed`])
    },
  )
})

// Undo right after opening a study said "Nothing to undo." while the tree listed the file's history.
describe("undo after opening a study", () => {
  it("says why the file's changes cannot be undone", () => {
    const undo = commandById("edit.undo")
    const opened = { canUndo: false, history: [{ id: "h-1" }] } as unknown as StudySnapshot
    expect(undo.disabledReason?.({ ...stubCtx, snap: opened })).toBe(
      "Changes saved before the study was opened can't be undone.",
    )
    const empty = { canUndo: false, history: [] } as unknown as StudySnapshot
    expect(undo.disabledReason?.({ ...stubCtx, snap: empty })).toBe("Nothing to undo.")
  })
})

// A button that sends a session command is greyed out, until that command's earlier steps are
// there, with the agent's own refusal: what is missing and the command that supplies it.
describe("a button whose command needs an earlier step", () => {
  const sending = COMMAND_SPECS.flatMap((c) =>
    c.sends === undefined ? [] : [{ c, sends: c.sends }],
  )

  it("says what is missing and the command that supplies it, as the agent is told", async () => {
    expect(sending.map(({ c }) => c.id)).toEqual(
      expect.arrayContaining(["study.run", "report.export"]),
    )
    const part = await bracket()
    for (const snap of [null, part])
      for (const { c, sends } of sending) {
        const missing = firstMissing(sends, prerequisitesMet(snap))
        if (missing !== null)
          expect(c.disabledReason?.({ ...stubCtx, snap }), c.id).toBe(prerequisiteReason(missing))
      }
    expect(commandById("study.run").disabledReason?.({ ...stubCtx, snap: part })).toBe(
      "No material yet. Assign one with material.assign.",
    )
    expect(commandById("report.export").disabledReason?.({ ...stubCtx, snap: part })).toBe(
      "No results yet. Run the study with study.run.",
    )
  })
})
