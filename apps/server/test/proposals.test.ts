import type { SessionEvent, StudySnapshot } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { claude, example, fail, maya, newSession, ok, valueOf } from "./helpers.ts"

/*
 * WB-propose: study.apply with propose commits nothing and waits for the person, who accepts
 * (exactly the commands shown, as one change credited to the agent and approved by them) or
 * rejects it with a reason the agent can read. Any other setup change drops it.
 */

const PROPOSED = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
] as const

const withPart = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  return session
}

const propose = async (
  session: Awaited<ReturnType<typeof withPart>>,
  commands: readonly unknown[] = PROPOSED,
) => {
  const reply = await ok(session, { cmd: "study.apply", commands, propose: true }, claude)
  const value = valueOf("study.apply", reply)
  if (value.proposal === undefined) throw new Error("no proposal in the reply")
  return value.proposal
}

/** What a proposal must leave alone: the setup, its history and the undo stack. */
const setupOf = (snap: StudySnapshot) => ({
  revision: snap.revision,
  items: snap.items,
  material: snap.material,
  history: snap.history,
  canUndo: snap.canUndo,
  canRedo: snap.canRedo,
})

describe("proposals", () => {
  it("commit nothing: history, undo and the setup stay as they were", async () => {
    const session = await withPart()
    const before = setupOf(session.snapshot())
    const { id, version } = await propose(session)
    const snap = session.snapshot()
    expect(setupOf(snap)).toEqual(before)
    expect(snap.version).toBe(version)
    const proposal = snap.proposal
    expect(proposal?.id).toBe(id)
    expect(proposal?.status).toEqual({ state: "pending" })
    expect(proposal?.by).toEqual(claude)
    expect(proposal?.revision).toBe(snap.revision)
    // What the app draws as ghosts and the words beside them.
    expect(proposal?.items.map((i) => i.label)).toEqual(["Fixed-1", "Force-1"])
    expect(proposal?.intent.map((l) => l.sentence).join(" ")).toMatch(/Held fixed/)
    expect(proposal?.changes).toHaveLength(3)
  })

  it("on accept apply exactly the commands shown, as one change by the agent approved by the person", async () => {
    const session = await withPart()
    const events: SessionEvent[] = []
    session.subscribe((e) => events.push(e))
    const { id } = await propose(session)
    const shown = session.snapshot().proposal
    const before = session.snapshot().history.length

    const accepted = await ok(session, { cmd: "proposal.accept", id }, maya)
    const snap = session.snapshot()
    const added = snap.history.slice(before)
    expect(added.map((h) => h.cmd)).toEqual(shown?.commands)
    for (const entry of added) {
      expect(entry.author).toEqual(claude)
      expect(entry.approvedBy).toEqual(maya)
      expect(entry.sentence).toMatch(/^Claude \(agent, approved by Maya\): /)
    }
    expect(snap.items.map((i) => i.sentence)).toEqual(shown?.items.map((i) => i.sentence))
    expect(valueOf("proposal.accept", accepted).dryRun).toBe(false)
    expect(snap.proposal?.status).toEqual({ state: "accepted", by: maya })
    expect(events.filter((e) => e.type === "proposal.changed").map((e) => e.state)).toEqual([
      "pending",
      "accepted",
    ])

    // One undo step takes the whole proposal back.
    await ok(session, { cmd: "history.undo" }, maya)
    expect(session.snapshot().history).toHaveLength(before)
  })

  it("cannot be put back by an agent once taken back: only a person redoes an approval", async () => {
    const session = await withPart()
    const { id } = await propose(session)
    await ok(session, { cmd: "proposal.accept", id }, maya)
    const accepted = session.snapshot().history
    await ok(session, { cmd: "history.undo" }, maya)
    const undone = session.snapshot().history
    for (const by of [claude, { kind: "script", name: "Maya" }] as const) {
      const error = await fail(session, { cmd: "history.redo" }, by)
      expect(error.message).toContain("only a person can redo it")
      expect(session.snapshot().history).toEqual(undone)
    }
    await ok(session, { cmd: "history.redo" }, maya)
    expect(session.snapshot().history).toEqual(accepted)
  })

  it("are dropped by any other setup change, and a stale accept is refused", async () => {
    const session = await withPart()
    const { id } = await propose(session)
    await ok(session, { cmd: "mesh.set", size: "3 mm" }, maya)
    expect(session.snapshot().proposal?.status).toEqual({ state: "stale" })
    const before = session.snapshot().history.length
    const refused = await fail(session, { cmd: "proposal.accept", id }, maya)
    expect(refused.code).toBe("ProposalStale")
    expect(session.snapshot().history).toHaveLength(before)
  })

  it("are dropped by undo and by a newer proposal", async () => {
    const session = await withPart()
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" }, maya)
    const first = await propose(session, [{ cmd: "support.add", kind: "fixed", target: "hole1" }])
    await ok(session, { cmd: "history.undo" }, maya)
    expect(session.snapshot().proposal?.status.state).toBe("stale")
    expect((await fail(session, { cmd: "proposal.accept", id: first.id }, maya)).code).toBe(
      "ProposalStale",
    )

    const second = await propose(session, [{ cmd: "support.add", kind: "fixed", target: "hole1" }])
    const third = await propose(session, [{ cmd: "support.add", kind: "fixed", target: "hole2" }])
    expect(third.id).not.toBe(second.id)
    expect((await fail(session, { cmd: "proposal.accept", id: second.id }, maya)).code).toBe(
      "ProposalStale",
    )
    await ok(session, { cmd: "proposal.accept", id: third.id }, maya)
  })

  it("cannot be accepted or rejected by an agent", async () => {
    const session = await withPart()
    const { id } = await propose(session)
    for (const command of [
      { cmd: "proposal.accept", id },
      { cmd: "proposal.reject", id, reason: "self-review" },
    ]) {
      const refused = await fail(session, command, claude)
      expect(refused.code).toBe("InvalidCommand")
      expect(refused.message).toMatch(/only a person/i)
    }
    expect(session.snapshot().proposal?.status).toEqual({ state: "pending" })
  })

  it("on reject change nothing and keep the person's reason for the agent", async () => {
    const session = await withPart()
    const before = setupOf(session.snapshot())
    const { id } = await propose(session)
    const reason = "The bracket is welded at the base, not bolted."
    await ok(session, { cmd: "proposal.reject", id, reason }, maya)
    const snap = session.snapshot()
    expect(setupOf(snap)).toEqual(before)
    expect(snap.proposal?.status).toEqual({ state: "rejected", by: maya, reason })
    expect((await fail(session, { cmd: "proposal.accept", id }, maya)).code).toBe("ProposalStale")
  })

  it("take an empty reason as none", async () => {
    const session = await withPart()
    const { id } = await propose(session)
    await ok(session, { cmd: "proposal.reject", id, reason: "   " }, maya)
    expect(session.snapshot().proposal?.status).toEqual({
      state: "rejected",
      by: maya,
      reason: null,
    })
  })

  it("attach when the same agent proposes the same commands on the same study again", async () => {
    const session = await withPart()
    const first = await propose(session)
    const again = await propose(session)
    expect(again).toEqual(first)
    // After the answer, asking again gets the same answer instead of a new proposal.
    await ok(session, { cmd: "proposal.reject", id: first.id, reason: "No." }, maya)
    expect((await propose(session)).id).toBe(first.id)
  })

  it("are made anew when the same commands are proposed after the setup moved", async () => {
    const session = await withPart()
    const first = await propose(session)
    await ok(session, { cmd: "mesh.set", size: "3 mm" }, maya)
    const second = await propose(session)
    expect(second.id).not.toBe(first.id)
    expect(session.snapshot().proposal?.status.state).toBe("pending")
  })

  it("refuse a batch that fails, naming the command, and make no proposal", async () => {
    const session = await withPart()
    const refused = await fail(
      session,
      {
        cmd: "study.apply",
        commands: [{ cmd: "support.add", kind: "fixed", target: "hole99" }],
        propose: true,
      },
      claude,
    )
    expect(refused.message).toMatch(/commands\[0\]/)
    expect(session.snapshot().proposal).toBeNull()
  })

  it("take propose or dryRun, not both", async () => {
    const session = await withPart()
    const refused = await fail(
      session,
      { cmd: "study.apply", commands: PROPOSED, propose: true, dryRun: true },
      claude,
    )
    expect(refused.code).toBe("InvalidCommand")
  })
})
