import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RenderResult, ResultsListed, ProbeResult, StudySnapshot } from "@loadpath/contracts"
import { STALE_CHANGED } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { claude, example, fail, maya, ok, solve, tempDir, testSession } from "./helpers.ts"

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
    probe: (await ok(session, { cmd: "results.probe", at: "weakest" }, claude))
      .value as ProbeResult,
    list: (await ok(session, { cmd: "results.list", target: "face.top" }, claude))
      .value as ResultsListed,
    render: (
      (await ok(session, { cmd: "results.render", field: "vonMises" }, claude))
        .value as RenderResult
    ).base64,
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

describe("results kept with the study", () => {
  it("open again in a new session exactly as they were, with no new solve", async () => {
    const { dir, file, first } = await solvedAndSaved()
    const before = await readsOf(first)
    // The first session ends, and its scratch folder with it: the kept results are beside the
    // study, not in scratch.
    await first.close()

    const second = testSession({ workDir: dir })
    const opened = await ok(second, { cmd: "study.open", path: file })
    expect((opened.value as { note?: string }).note).toBeUndefined()
    const snap: StudySnapshot = second.snapshot()
    expect(snap.results?.stale).toBe(false)
    expect(snap.results?.staleReason).toBeNull()
    expect(snap.resultsNote ?? null).toBeNull()
    expect(await readsOf(second)).toEqual(before)

    // Already fresh: a run answers the kept results and solves nothing.
    const again = await ok(second, { cmd: "study.run" })
    expect((again.value as { outcome: string }).outcome).toBe("alreadyFresh")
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
    const opened = await ok(second, { cmd: "study.open", path: file })
    const note = (opened.value as { note?: string }).note
    expect(note).toMatch(/saved results .* could not be read/i)
    const snap = second.snapshot()
    expect(snap.results).toBeNull()
    expect(snap.resultsNote).toBe(note)
    const error = await fail(second, { cmd: "results.summary" }, claude)
    expect(error.code).toBe("NoResults")
    expect(error.message).toBe(note)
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
    expect(files).toEqual(["fields.bin", "results.json"])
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
