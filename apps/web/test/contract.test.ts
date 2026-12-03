import { join } from "node:path"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import type { Author, CommandJson } from "@loadpath/contracts"
import { createSession, encodeEvent, type Session } from "@loadpath/server"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient } from "../src/client/session-client"
import { BlobMetaSchema, decodeBlob, type BlobDType } from "../src/protocol/blobs"
import { decodeCommandResult } from "../src/protocol/rpc"
import { StudySnapshotSchema, type StudySnapshot } from "../src/protocol/snapshot"
import { loadGeometryScene, loadResultScene } from "../src/state/scene-loader"

/*
 * One scripted session, run through the in-browser mock and through a real in-process core
 * session. Both must produce snapshots the browser's schema decodes, the same structure for the
 * same commands, and blobs the scene loaders accept. If the mock drifts from the server, the
 * ?mock=1 demo would show a UI the real app never does; this test stops that.
 */

const maya: Author = { kind: "human", name: "Maya" }
const claude: Author = { kind: "agent", name: "Claude" }
const STEP = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")

const script = (stepPath: string): readonly [CommandJson, Author][] => [
  [{ cmd: "geometry.import", path: stepPath }, maya],
  [{ cmd: "material.assign", material: "al-6061-t6" }, maya],
  [
    {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "hole", smallest: 2 } },
    },
    claude,
  ],
  [{ cmd: "support.add", kind: "fixed", target: "holes.mount[*]" }, claude],
  [{ cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" }, maya],
  [{ cmd: "study.set", targetSafetyFactor: 2 }, maya],
  [{ cmd: "study.run" }, maya],
]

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

const decode = (raw: unknown): StudySnapshot =>
  // Through JSON, as the snapshot travels over the socket.
  Schema.decodeUnknownSync(StudySnapshotSchema)(JSON.parse(JSON.stringify(raw)))

/** What must agree between mock and server for the same script. */
const shape = (s: StudySnapshot) => ({
  geometry: s.geometry.status,
  material: s.material?.id ?? null,
  selections: s.selections.map((x) => [x.name, x.status, x.members.length]),
  items: s.items.map((i) => [i.id, i.kind, i.type, i.createdBy, i.status]),
  history: s.history.map((h) => [h.author, h.cmd.cmd]),
  errors: s.problems.filter((p) => p.severity === "error").map((p) => p.code),
  canUndo: s.canUndo,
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
  const res = await loadResultScene(client as SessionClient, skin, fields, signal)
  return { faces: geo.surface.faceIds.length, vertices: res.vonMises.length }
}

describe("mock and server speak the same snapshot", () => {
  it("runs one script through both; both decode and agree on structure", async () => {
    const mock = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const [cmd, author] of script("l-bracket.step")) {
      const r = await mock.execute(cmd, author)
      expect(r.ok, `mock ${cmd.cmd}: ${JSON.stringify(r)}`).toBe(true)
    }
    const mockRes = await mock.snapshot()
    if (!mockRes.ok) throw new Error(mockRes.error.message)
    const mockSnap = decode(mockRes.snapshot)

    const session = createSession({ workDir: mkdtempSync(join(tmpdir(), "loadpath-contract-")) })
    for (const [cmd, author] of script(STEP)) {
      // Encoded exactly as the server's socket handler sends it.
      const raw = await session.execute(cmd, author)
      const wire = raw.ok ? { ...raw, events: raw.events.map(encodeEvent) } : raw
      const r = decodeCommandResult(JSON.parse(JSON.stringify(wire)))
      expect(r.ok, `server ${cmd.cmd}: ${JSON.stringify(r)}`).toBe(true)
    }
    const serverSnap = decode(session.snapshot())

    expect(shape(mockSnap)).toEqual(shape(serverSnap))
    // History sentences come from the same @loadpath/study code on both sides.
    expect(mockSnap.history.map((h) => h.sentence.split(":")[0])).toEqual(
      serverSnap.history.map((h) => h.sentence.split(":")[0]),
    )

    const fromMock = await loadScenes(mock, mockSnap)
    const fromServer = await loadScenes(serverClient(session), serverSnap)
    expect(fromMock.faces).toBeGreaterThan(0)
    expect(fromServer.faces).toBeGreaterThan(0)
    expect(fromServer.vertices).toBeGreaterThan(0)
  }, 240_000)
})
