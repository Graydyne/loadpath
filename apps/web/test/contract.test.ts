import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Author,
  type CommandJson,
  type CommandResult,
  type SessionEvent,
  decodeRpcResult,
} from "@loadpath/contracts"
import { createSession, encodeEvent, type Session } from "@loadpath/server"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient } from "../src/client/session-client"
import { BlobMetaSchema, decodeBlob, type BlobDType } from "../src/protocol/blobs"
import type { ExecResult } from "../src/protocol/rpc"
import { StudySnapshotSchema, type StudySnapshot } from "../src/protocol/snapshot"
import { loadGeometryScene, loadResultScene } from "../src/state/scene-loader"

/*
 * One scripted session, run through the in-browser demo and through a real in-process server
 * session. Both run the same session core, so for the same commands they must say the same
 * things: every reply's text, every error's message and fix, the events in order, the history
 * lines and the problems. The demo's part is the example STEP file (its face data is the file's
 * import, see demo-bracket.test.ts), but its solver is canned, so run numbers are not compared.
 */

const maya: Author = { kind: "human", name: "Maya" }
const claude: Author = { kind: "agent", name: "Claude" }
const STEP = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")

const SCRIPT: readonly (readonly [CommandJson, Author])[] = [
  [{ cmd: "geometry.import", path: "l-bracket.step" }, maya],
  [{ cmd: "study.check" }, claude],
  [{ cmd: "results.summary" }, claude],
  [{ cmd: "study.cancel" }, maya],
  [{ cmd: "material.assign", material: "al-6061-t6" }, maya],
  [{ cmd: "geometry.query", query: { kind: "hole" } }, claude],
  [{ cmd: "selection.name", name: "holes.all", target: { query: { kind: "hole" } } }, claude],
  [{ cmd: "support.add", kind: "fixed", target: "hole1", name: "Bolt" }, claude],
  [{ cmd: "support.add", kind: "fixed", target: "hole9" }, claude],
  [{ cmd: "agents.pause", paused: true }, maya],
  [{ cmd: "study.set", targetSafetyFactor: 3 }, claude],
  [{ cmd: "agents.pause", paused: true }, claude],
  [{ cmd: "agents.pause", paused: false }, maya],
  [
    {
      cmd: "study.apply",
      commands: [
        { cmd: "load.add", kind: "force", target: "hole2", value: "500 N", direction: "-Z" },
        { cmd: "mesh.set", size: "nonsense" },
      ],
    },
    claude,
  ],
  [
    {
      cmd: "study.apply",
      commands: [
        { cmd: "load.add", kind: "force", target: "hole2", value: "500 N", direction: "-Z" },
        { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "1 mm" },
      ],
    },
    claude,
  ],
  [{ cmd: "item.update", id: "load-1", patch: { value: "600 N" } }, maya],
  [{ cmd: "study.check" }, claude],
  [{ cmd: "study.run" }, maya],
  [{ cmd: "results.summary" }, claude],
  [{ cmd: "study.run" }, claude],
  [{ cmd: "study.set", targetSafetyFactor: 2.5 }, maya],
  [{ cmd: "results.summary" }, claude],
  [{ cmd: "history.undo", steps: 2 }, maya],
  [{ cmd: "history.redo" }, maya],
  [
    {
      cmd: "study.apply",
      commands: [{ cmd: "support.add", kind: "pinned", target: "hole3" }],
      propose: true,
    },
    claude,
  ],
  [{ cmd: "proposal.accept", id: "p-1" }, claude],
  [{ cmd: "proposal.reject", id: "p-1", reason: "Not a pin." }, maya],
  [
    {
      cmd: "study.apply",
      commands: [{ cmd: "support.add", kind: "fixed", target: "hole3" }],
      propose: true,
    },
    claude,
  ],
  [{ cmd: "proposal.accept", id: "p-2" }, maya],
  [{ cmd: "proposal.accept", id: "p-2" }, maya],
  [{ cmd: "markup.add", text: "Edge distance?", on: "hole1" }, claude],
  // Sent as a client that skips the type would: the session refuses it the same way on both.
  [{ cmd: "markup.reject", id: "note-1" } as unknown as CommandJson, maya],
  [{ cmd: "markup.reject", id: "note-1", reason: "Checked by hand." }, maya],
  [{ cmd: "study.save", path: "bracket.loadpath.json" }, maya],
  [{ cmd: "markup.reply", id: "note-1", text: "Thanks." }, claude],
  [{ cmd: "study.open", path: "bracket.loadpath.json" }, maya],
  [{ cmd: "markup.list" }, claude],
  [{ cmd: "study.check" }, claude],
]

/** An event as both sides must agree on it: everything but the part's face ids and numbers. */
const eventLine = (e: SessionEvent): string => {
  switch (e.type) {
    case "command.applied":
      return `applied by ${e.entry.author.name}: ${e.entry.sentence}`
    case "command.read":
      return `read ${e.cmd} by ${e.author.name}: ${e.faces.length} faces${"at" in e ? " at a point" : ""}`
    case "run.progress":
      return `progress ${e.progress.stage}`
    case "run.finished":
      return "run.finished"
    case "part.changed":
      return `part.changed ${e.file}, re-run ${e.autoRerun}`
    case "run.failed":
      return `run.failed ${e.error.code}: ${e.error.message}`
    case "run.cancelled":
      return `run.cancelled ${e.kind} by ${e.by.name}`
    case "job.ended":
      return `job.ended ${e.kind} ${e.outcome} by ${e.author.name}`
    case "geometry.changed":
      return "geometry.changed"
    case "selection.rematched":
      return `selection.rematched ${e.report.matched.length}/${e.report.ambiguous.length}/${e.report.lost.length}`
    case "study.changed":
      return `study.changed ${e.reason}`
    case "agents.paused":
      return `agents.paused ${e.paused} by ${e.by.name}`
    case "standards.changed":
      return "standards.changed"
    case "agents.connected":
      return `agents.connected ${e.connected.map((a) => a.name).join(", ")}`
    case "view.focus":
      return `view.focus by ${e.author.name}: ${e.faces.length} faces, camera ${e.camera}`
    case "view.set":
      return `view.set by ${e.author.name}`
    case "view.turn":
      return `view.turn ${e.view} by ${e.author.name}, camera ${e.camera}`
    case "probe.pinned":
      return `probe.pinned by ${e.author.name}`
    case "selection.set":
      return `selection.set by ${e.author.name}: ${e.faces.length} faces`
    case "report.show":
      return `report.show ${e.format} by ${e.author.name}`
    case "markups.changed":
      return `markups.changed ${e.id} by ${e.author.name}: ${e.change}`
    case "proposal.changed":
      return `proposal.changed ${e.id} ${e.state}`
  }
}

/** JSON without the times entries were made at, which differ run to run. */
const timeless = (value: unknown): string =>
  JSON.stringify(value, (key, v: unknown) => (key === "at" ? null : v))

type Value = Readonly<Record<string, unknown>>

// Snapshot versions count each session's own changes (agents connecting, too).
const applied = (v: Value): string =>
  timeless({
    ...v,
    items: (v["items"] as unknown[]).length,
    ...(v["proposal"] === undefined
      ? {}
      : { proposal: { ...(v["proposal"] as object), version: null } }),
  })
const solved = (): string => "solved"
const saved = (v: Value): string => timeless({ ...v, path: null, bytes: null, rematch: null })

/** The commands whose words are not their value as it is (without times). */
const REPLY_WORDS: Partial<Record<CommandJson["cmd"], (v: Value) => string>> = {
  "geometry.query": (v) =>
    JSON.stringify((v["matches"] as { name: string; kind: string }[]).map((m) => m.name)),
  "study.apply": applied,
  "proposal.accept": applied,
  "proposal.reject": (v) => timeless({ ...v, version: null }),
  "study.run": solved,
  "results.summary": solved,
  "study.save": saved,
  "study.open": saved,
  // The notes file is beside the study, whose folder differs between the two sessions.
  "markup.list": (v) => timeless({ ...v, file: v["file"] === null ? null : "beside the study" }),
}

/** A reply's words: the error's text, or what a successful command says it did. */
const replyText = (cmd: CommandJson["cmd"], r: ExecResult): string => {
  if (!r.ok) return `${r.error.code}: ${r.error.message} | ${r.error.fix}`
  return (REPLY_WORDS[cmd] ?? timeless)(r.value as Value)
}

/** Each command's reply and its events, collapsing a stage's progress steps to one line. */
async function transcript(execute: (c: CommandJson, a: Author) => Promise<ExecResult>) {
  const lines: string[] = []
  for (const [command, author] of SCRIPT) {
    const r = await execute(command, author)
    lines.push(`${command.cmd} by ${author.name}: ${replyText(command.cmd, r)}`)
    if (!r.ok) continue
    for (const line of r.events.map((e) => `  ${eventLine(e)}`))
      if (line !== lines.at(-1) || !line.startsWith("  progress")) lines.push(line)
  }
  return lines
}

/** The server session behind the browser's client interface (blobs decoded the same way). */
function serverClient(session: Session): Pick<SessionClient, "fetchBlob"> {
  return {
    fetchBlob: async <D extends BlobDType>(id: string, dtype: D) => {
      const blob = session.blob(id)
      if (!blob) throw new Error(`no blob ${id}`)
      const meta = Schema.decodeUnknownSync(BlobMetaSchema)(blob.meta)
      const bytes = blob.data.buffer.slice(
        blob.data.byteOffset,
        blob.data.byteOffset + blob.data.byteLength,
      )
      return decodeBlob(meta, bytes as ArrayBuffer, dtype)
    },
  }
}

const decode = (raw: StudySnapshot): StudySnapshot =>
  // Encoded, through JSON and decoded, as the server's socket handler sends the snapshot.
  Schema.decodeUnknownSync(StudySnapshotSchema)(
    JSON.parse(JSON.stringify(Schema.encodeSync(StudySnapshotSchema)(raw))),
  )

/** Encoded and decoded exactly as the server's socket handler sends a reply. */
const overTheWire = (raw: CommandResult): ExecResult => {
  const wire = raw.ok ? { ...raw, events: raw.events.map(encodeEvent) } : raw
  const decoded = decodeRpcResult("execute", JSON.parse(JSON.stringify(wire)))
  if (Result.isFailure(decoded)) throw new Error(`undecodable reply: ${JSON.stringify(wire)}`)
  return decoded.success as ExecResult
}

/** What must agree between demo and server for the same script, besides the transcript. */
const shape = (s: StudySnapshot) => ({
  geometry: s.geometry.status,
  material: s.material?.id ?? null,
  selections: s.selections.map((x) => [x.name, x.status, x.members.length]),
  items: s.items.map((i) => [i.id, i.kind, i.type, i.createdBy, i.status]),
  history: s.history.map((h) => [h.author, h.sentence]),
  problems: s.problems,
  canUndo: s.canUndo,
  canRedo: s.canRedo,
  agents: s.agents,
  proposal: s.proposal === null ? null : [s.proposal.id, s.proposal.status],
  results: s.results === null ? null : { stale: s.results.stale, hasSkin: s.results.skin !== null },
})

async function loadScenes(client: Pick<SessionClient, "fetchBlob">, s: StudySnapshot) {
  const signal = new AbortController().signal
  if (s.geometry.status !== "loaded" || s.geometry.tessellation === null)
    throw new Error("no tessellation")
  const geo = await loadGeometryScene(client as SessionClient, s.geometry.tessellation, signal)
  const skin = s.results?.skin
  const fields = s.results?.fields
  if (!skin || !fields) throw new Error("no results")
  const res = await loadResultScene(client as SessionClient, skin, fields, null, signal)
  return { faces: geo.surface.faceIds.length, vertices: res.stress?.vonMises.length ?? 0 }
}

describe("the demo and the server say the same things", () => {
  it("runs one script through both: same replies, events, history and problems", async () => {
    const demo = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    const fromDemo = await transcript((c, a) => demo.execute(c, a))

    const workDir = tempDir("loadpath-contract-")
    copyFileSync(STEP, join(workDir, "l-bracket.step"))
    const session = createSession({ workDir, scratchDir: join(workDir, ".scratch") })
    const fromServer = await transcript(async (c, a) => overTheWire(await session.execute(c, a)))

    expect(fromDemo).toEqual(fromServer)

    // The script reruns the study at the end, so both hold results again.
    await demo.execute({ cmd: "study.run" }, maya)
    await session.execute({ cmd: "study.run" }, maya)
    const demoRes = await demo.snapshot()
    if (!demoRes.ok) throw new Error(demoRes.error.message)
    const demoSnap = decode(demoRes.snapshot)
    const serverSnap = decode(session.snapshot())
    expect(shape(demoSnap)).toEqual(shape(serverSnap))

    const fromMock = await loadScenes(demo, demoSnap)
    const fromServerScenes = await loadScenes(serverClient(session), serverSnap)
    expect(fromMock.faces).toBeGreaterThan(0)
    expect(fromServerScenes.faces).toBeGreaterThan(0)
    expect(fromServerScenes.vertices).toBeGreaterThan(0)
  }, 240_000)
})
