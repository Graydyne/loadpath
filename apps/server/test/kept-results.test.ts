import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { StudySnapshot } from "@loadpath/contracts"
import { STALE_CHANGED } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import {
  answer,
  claude,
  example,
  fail,
  maya,
  ok,
  solve,
  tempDir,
  testSession,
  valueOf,
} from "./helpers.ts"

/*
 * Results kept with the study (issue #4): a solved run is written beside the study file, so a
 * quit, a relaunch or a restart to update opens it again exactly as it was, with no new solve. It
 * comes back current only while the setup is the one it solved; otherwise out of date, never as
 * current. A damaged file is ignored with a plain notice.
 */

const setUp = async (session: Session) => {
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "mesh.set", size: "coarse" },
      { cmd: "study.set", targetSafetyFactor: 2 },
    ],
  })
}

/** A solved, saved bracket study in a fresh folder: the first launch. */
const solvedAndSaved = async () => {
  const dir = tempDir("loadpath-kept-")
  const file = join(dir, "bracket.loadpath.json")
  const first = testSession({ workDir: dir })
  await setUp(first)
  await ok(first, { cmd: "study.save", path: file })
  const summary = await solve(first)
  return { dir, file, first, summary }
}

/** Everything a client can read of the results, blobs as bytes. */
const readsOf = async (session: Session) => {
  const snap = session.snapshot()
  const results = snap.results
  if (results === null) throw new Error("no results")
  const blobBytes = (id: string) => Array.from(session.blob(id)?.data ?? [])
  const fields = results.fields
  const skin = results.skin
  return {
    summary: (await ok(session, { cmd: "results.summary" }, claude)).value,
    probe: await answer(session, { cmd: "results.probe", at: "weakest" }, claude),
    list: await answer(session, { cmd: "results.list", target: "face.top" }, claude),
    render: (await answer(session, { cmd: "results.render", field: "vonMises" }, claude)).base64,
    finishedAt: results.finishedAt,
    skin: skin === null ? null : [skin.positions, skin.indices, skin.faceIds].map(blobBytes),
    fields:
      fields === null
        ? null
        : Object.entries(fields).map(([key, f]) => [
            key,
            f === null ? null : blobBytes(f.blob),
            f?.range,
          ]),
  }
}

const resultsFolder = (dir: string) => join(dir, "bracket.loadpath.results")

/** The checksum an earlier Loadpath wrote beside its results (session-core kept-results.ts). */
const checksumOf = (bytes: Uint8Array, text: string): string => {
  let h1 = 0xdeadbeef ^ bytes.byteLength
  let h2 = 0x41c6ce57 ^ text.length
  const mix = (c: number) => {
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  for (const word of new Uint32Array(new Uint8Array(bytes).buffer)) mix(word)
  for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i))
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

describe("results an earlier Loadpath kept", () => {
  it("open with no verdict when the part moved too far, whatever they said", async () => {
    const dir = tempDir("loadpath-kept-")
    const file = join(dir, "bracket.loadpath.json")
    const first = testSession({ workDir: dir })
    await setUp(first)
    await ok(first, {
      cmd: "material.assign",
      custom: { name: "Typo", E: "2 MPa", nu: 0.3, density: "2.7 g/cm^3", yield: "900 MPa" },
    })
    await ok(first, { cmd: "study.save", path: file })
    expect((await solve(first)).verdict.outcome).toBe("unchecked")

    // As it was written before motion was judged: it held, and nothing says how far it moved.
    const document = join(resultsFolder(dir), "results.json")
    const kept = JSON.parse(readFileSync(document, "utf8"))
    const { motion: _, ...verdict } = kept.summary.verdict
    kept.summary.verdict = {
      ...verdict,
      outcome: "holds",
      headline: "Holds: safety factor 9 against a target of 2.",
      pass: true,
    }
    kept.checksum = checksumOf(
      readFileSync(join(resultsFolder(dir), "fields.bin")),
      JSON.stringify([kept.study, kept.finishedAt, kept.summary, kept.run]),
    )
    writeFileSync(document, JSON.stringify(kept))

    const second = testSession({ workDir: dir })
    expect((await answer(second, { cmd: "study.open", path: file })).note).toBeUndefined()
    expect(second.snapshot().results?.summary.verdict).toMatchObject({
      outcome: "unchecked",
      pass: null,
      headline: expect.stringMatching(/^No verdict: the part moves/),
    })
  }, 300_000)
})

describe("results an earlier Loadpath kept beside a red badge", () => {
  it("open with no verdict, and leave the saved file as it is", async () => {
    const { dir, file } = await solvedAndSaved()
    const document = join(resultsFolder(dir), "results.json")
    const kept = JSON.parse(readFileSync(document, "utf8"))
    const message = "The safety factor went from 3.63 to 3.17 on a finer mesh."
    kept.summary.quality = {
      badge: "red",
      checks: [{ id: "convergence", status: "fail", message }],
    }
    kept.summary.verdict = {
      ...kept.summary.verdict,
      outcome: "holds",
      headline: "Holds: safety factor 3.17 against a target of 2.",
      pass: true,
    }
    kept.checksum = checksumOf(
      readFileSync(join(resultsFolder(dir), "fields.bin")),
      JSON.stringify([kept.study, kept.finishedAt, kept.summary, kept.run]),
    )
    const written = JSON.stringify(kept)
    writeFileSync(document, written)
    const studyWritten = readFileSync(file, "utf8")

    const second = testSession({ workDir: dir })
    const revision = (await answer(second, { cmd: "study.open", path: file })).note
    expect(revision).toBeUndefined()
    expect(second.snapshot().results).toMatchObject({
      stale: false,
      summary: { verdict: { outcome: "unchecked", pass: null, detail: message } },
    })
    await second.close()
    expect(readFileSync(document, "utf8")).toBe(written)
    expect(readFileSync(file, "utf8")).toBe(studyWritten)
  }, 300_000)
})

describe("results kept with the study", () => {
  it("open again in a new session exactly as they were, with no new solve", async () => {
    const { dir, file, first } = await solvedAndSaved()
    const before = await readsOf(first)
    // The first session ends, and its scratch folder with it: the kept results are beside the
    // study, not in scratch.
    await first.close()

    const second = testSession({ workDir: dir })
    const opened = await answer(second, { cmd: "study.open", path: file })
    expect(opened.note).toBeUndefined()
    const snap: StudySnapshot = second.snapshot()
    expect(snap.results?.stale).toBe(false)
    expect(snap.results?.staleReason).toBeNull()
    expect(snap.resultsNote ?? null).toBeNull()
    expect(await readsOf(second)).toEqual(before)

    // Already fresh: a run answers the kept results and solves nothing.
    const again = await ok(second, { cmd: "study.run" })
    expect(valueOf("study.run", again).outcome).toBe("alreadyFresh")
    expect(again.events).toEqual([])
  }, 300_000)

  it("come back out of date when the setup changed after the run, never as current", async () => {
    const { dir, file } = await solvedAndSaved()

    // A later launch changes a load and saves, without running.
    const second = testSession({ workDir: dir })
    await ok(second, { cmd: "study.open", path: file })
    await ok(second, { cmd: "item.update", id: "load-1", patch: { value: "800 N" } })
    await ok(second, { cmd: "study.save" })

    const third = testSession({ workDir: dir })
    await ok(third, { cmd: "study.open", path: file })
    const results = third.snapshot().results
    expect(results?.stale).toBe(true)
    expect(results?.staleReason).toBe(STALE_CHANGED)
    expect((await fail(third, { cmd: "results.summary" }, claude)).code).toBe("ResultsStale")
    expect((await fail(third, { cmd: "results.probe", at: "weakest" }, claude)).code).toBe(
      "ResultsStale",
    )
  }, 300_000)

  it("are ignored with a plain notice when the file is damaged, and the study still opens", async () => {
    const { dir, file } = await solvedAndSaved()
    const folder = resultsFolder(dir)
    const data = readdirSync(folder).find((f) => f.endsWith(".bin"))
    if (data === undefined) throw new Error("no field file was written")
    const bytes = readFileSync(join(folder, data))
    bytes[Math.floor(bytes.length / 2)] = (bytes[Math.floor(bytes.length / 2)] ?? 0) ^ 0xff
    writeFileSync(join(folder, data), bytes)

    const second = testSession({ workDir: dir })
    const { note } = await answer(second, { cmd: "study.open", path: file })
    expect(note).toMatch(/saved results .* could not be read/i)
    const snap = second.snapshot()
    expect(snap.results).toBeNull()
    expect(snap.resultsNote).toBe(note)
    const error = await fail(second, { cmd: "results.summary" }, claude)
    expect(error.code).toBe("NoResults")
    expect(error.message).toBe(`No results yet: ${note}`)
    expect(error.fix).toContain("study.run")
  }, 300_000)

  it("are ignored with a plain notice when the results document is cut short", async () => {
    const { dir, file } = await solvedAndSaved()
    const manifest = join(resultsFolder(dir), "results.json")
    const text = readFileSync(manifest, "utf8")
    writeFileSync(manifest, text.slice(0, Math.floor(text.length / 2)))

    const second = testSession({ workDir: dir })
    await ok(second, { cmd: "study.open", path: file })
    expect(second.snapshot().results).toBeNull()
    expect(second.snapshot().resultsNote).toMatch(/could not be read/)
  }, 300_000)

  it("are written by the first save of a study run before it had a file", async () => {
    const dir = tempDir("loadpath-kept-")
    const file = join(dir, "bracket.loadpath.json")
    const first = testSession({ workDir: dir })
    await setUp(first)
    await solve(first)
    await ok(first, { cmd: "study.save", path: file })
    const before = await readsOf(first)

    const second = testSession({ workDir: dir })
    await ok(second, { cmd: "study.open", path: file })
    expect(second.snapshot().results?.stale).toBe(false)
    expect(await readsOf(second)).toEqual(before)
  }, 300_000)

  it("stay small: the summary as JSON and each field once, as raw arrays", async () => {
    const { dir } = await solvedAndSaved()
    const files = readdirSync(resultsFolder(dir)).toSorted()
    // follow.json is the run log the verdict diff reads: a few lines per run.
    expect(files).toEqual(["fields.bin", "follow.json", "results.json"])
  }, 300_000)

  it("are not written beside a study an agent may not write next to", async () => {
    const outside = tempDir("loadpath-kept-outside-")
    const file = join(outside, "bracket.loadpath.json")
    const person = testSession({ workDir: outside })
    await setUp(person)
    await ok(person, { cmd: "study.save", path: file }, maya)

    // An agent opens it from another study folder and runs it.
    const agent = testSession({ workDir: tempDir("loadpath-kept-agent-") })
    await ok(agent, { cmd: "study.open", path: file }, claude)
    await solve(agent, claude)
    expect(readdirSync(outside)).not.toContain("bracket.loadpath.results")
  }, 300_000)
})
