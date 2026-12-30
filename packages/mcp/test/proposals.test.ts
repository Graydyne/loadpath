import { HUMAN_ONLY_COMMANDS, type SessionEvent } from "@loadpath/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { TOOLS } from "../src/index.ts"
import { type Harness, connect, example } from "./harness.ts"

/*
 * study_apply with propose: the agent's setup waits on the model for the person, and the call
 * waits for the answer the way study_run waits for a job: bounded, then "still waiting", and the
 * same call again attaches instead of proposing twice.
 */

const maya = { kind: "human", name: "Maya" } as const
const COMMANDS = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
]

let h: Harness | null = null
afterEach(async () => {
  await h?.close()
  h = null
})

/** Answer the proposal as the person once the session shows it. */
const whenProposed = (harness: Harness, answer: (id: string) => Promise<unknown>) => {
  const off = harness.session.subscribe((e: SessionEvent) => {
    if (e.type === "proposal.changed" && e.state === "pending") {
      off()
      void answer(e.id)
    }
  })
}

describe("study_apply with propose", () => {
  it("waits for the person and reports an accept with what it applied", async () => {
    h = await connect({ waitMs: 5_000 })
    await h.call("geometry_import", { path: example("l-bracket") })
    const session = h.session
    whenProposed(h, (id) => session.execute({ cmd: "proposal.accept", id }, maya))
    const reply = await h.call("study_apply", { commands: COMMANDS, propose: true })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/^Maya accepted proposal p-1/)
    expect(reply.text).toMatch(/support-1/)
    expect(session.snapshot().history.at(-1)?.approvedBy).toEqual(maya)
  })

  it("hands the agent the person's reason when they reject", async () => {
    h = await connect({ waitMs: 5_000 })
    await h.call("geometry_import", { path: example("l-bracket") })
    const session = h.session
    const reason = "Hold it at both bolt holes."
    whenProposed(h, (id) => session.execute({ cmd: "proposal.reject", id, reason }, maya))
    const reply = await h.call("study_apply", { commands: COMMANDS, propose: true })
    expect(reply.text).toContain(`Reason: "${reason}"`)
    expect(session.snapshot().items).toHaveLength(0)
  })

  it("answers still waiting when the person takes longer, and the same call attaches", async () => {
    h = await connect({ waitMs: 50 })
    await h.call("geometry_import", { path: example("l-bracket") })
    const first = await h.call("study_apply", { commands: COMMANDS, propose: true })
    expect(first.text).toMatch(/^still waiting: Proposal p-1 /)
    // The person may be looking at the chat, not the app: the agent is told to say it there.
    expect(first.text).toContain(
      'Tell them in the chat, in one plain sentence: "Waiting in Loadpath: accept or reject 2 changes."',
    )
    const again = await h.call("study_apply", { commands: COMMANDS, propose: true })
    expect(again.text).toMatch(/^still waiting: Proposal p-1 /)
    expect(h.session.snapshot().proposal?.id).toBe("p-1")
    // Answered between the calls: the next identical call reports it instead of proposing again.
    await h.session.execute({ cmd: "proposal.accept", id: "p-1" }, maya)
    const after = await h.call("study_apply", { commands: COMMANDS, propose: true })
    expect(after.text).toMatch(/^Maya accepted proposal p-1/)
  })

  it("tells the client what it is waiting for, and a JSON reader what to say", async () => {
    h = await connect({ waitMs: 50 })
    await h.call("geometry_import", { path: example("l-bracket") })
    const said: string[] = []
    const reply = await h.call(
      "study_apply",
      { commands: COMMANDS.slice(0, 1), propose: true, format: "json" },
      (_progress, message) => said.push(message ?? ""),
    )
    expect(said).toContain("Waiting in Loadpath: accept or reject 1 change.")
    expect(JSON.parse(reply.text)).toMatchObject({
      tellTheUser: "Waiting in Loadpath: accept or reject 1 change.",
      proposal: { status: { state: "pending" } },
    })
  })

  it("says a dropped proposal was dropped", async () => {
    h = await connect({ waitMs: 5_000 })
    await h.call("geometry_import", { path: example("l-bracket") })
    const session = h.session
    whenProposed(h, () => session.execute({ cmd: "mesh.set", size: "3 mm" }, maya))
    const reply = await h.call("study_apply", { commands: COMMANDS, propose: true })
    expect(reply.text).toMatch(/dropped unapplied/)
  })
})

describe("human-only commands", () => {
  it("are sent by no tool", () => {
    const human = new Set<string>(HUMAN_ONLY_COMMANDS)
    expect(TOOLS.flatMap((t) => t.sends.filter((c) => human.has(c)))).toEqual([])
  })
})
