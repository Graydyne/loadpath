import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type Opened, type SampleOpened, sampleFiles } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { createSession } from "../src/index.ts"
import { EXAMPLES, claude, example, fail, ok, tempDir, testSession } from "./helpers.ts"

/*
 * study.sample opens a sample Loadpath ships from its samples folder, whatever the study folder
 * is. The packaged app's study folder is ~/Documents/Loadpath, which holds no samples: a relative
 * "l-bracket.step" only ever worked because development serves examples/ as the study folder.
 */

const inEmptyFolder = (samplesDir?: string) => {
  const workDir = tempDir()
  const session = testSession({ workDir, ...(samplesDir === undefined ? {} : { samplesDir }) })
  return { session, workDir }
}

const sampleOf = async (
  session: ReturnType<typeof createSession>,
  name: string,
  author?: unknown,
) => (await ok(session, { cmd: "study.sample", name }, author)).value as SampleOpened

/** A samples folder whose robot-arm-link is the bracket with a saved, ready-to-run study. */
const presetSamples = async (): Promise<string> => {
  const dir = tempDir()
  copyFileSync(example("l-bracket"), join(dir, "robot-arm-link.step"))
  const maker = testSession({ workDir: dir })
  await ok(maker, { cmd: "geometry.import", path: "robot-arm-link.step" })
  await ok(maker, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(maker, { cmd: "study.save", path: "robot-arm-link.loadpath.json" })
  copyFileSync(example("l-bracket"), join(dir, "l-bracket.step"))
  return dir
}

describe("study.sample", () => {
  it("finds every sample in the repo's examples, where the server looks from source", () => {
    expect(sampleFiles().filter((f) => !existsSync(join(EXAMPLES, f)))).toEqual([])
  })

  it("opens the bracket in an empty study folder, as a copy the person owns", async () => {
    const { session, workDir } = inEmptyFolder()
    const opened = await sampleOf(session, "l-bracket")
    expect(opened).toMatchObject({
      sample: "l-bracket",
      step: join(workDir, "l-bracket.step"),
      study: null,
    })
    expect(readFileSync(opened.step)).toEqual(readFileSync(example("l-bracket")))
    const snap = session.snapshot()
    expect(snap.geometry.status).toBe("loaded")
    expect(snap.history.at(-1)?.cmd).toEqual({ cmd: "geometry.import", path: opened.step })
  })

  it("lets an agent open it the same way", async () => {
    const { session } = inEmptyFolder()
    await sampleOf(session, "l-bracket", claude)
    expect(session.snapshot().geometry.status).toBe("loaded")
  })

  it("reuses its own copy, and never overwrites a different file of the same name", async () => {
    const { session, workDir } = inEmptyFolder()
    expect((await sampleOf(session, "l-bracket")).step).toBe(join(workDir, "l-bracket.step"))
    expect((await sampleOf(session, "l-bracket")).step).toBe(join(workDir, "l-bracket.step"))
    writeFileSync(join(workDir, "l-bracket.step"), "my own part")
    expect((await sampleOf(session, "l-bracket")).step).toBe(join(workDir, "l-bracket-2.step"))
    expect(readFileSync(join(workDir, "l-bracket.step"), "utf8")).toBe("my own part")
  })

  it("opens a sample's ready-to-run study, copied with its part", async () => {
    const { session, workDir } = inEmptyFolder(await presetSamples())
    const opened = await sampleOf(session, "robot-arm-link")
    expect(opened.study).toBe(join(workDir, "robot-arm-link.loadpath.json"))
    const snap = session.snapshot()
    expect(snap.file).toBe(opened.study)
    expect(snap.geometry.status).toBe("loaded")
    expect(snap.material?.id).toBe("al-6061-t6")
  })

  it("points a renamed copy's study at its renamed part", async () => {
    const { session, workDir } = inEmptyFolder(await presetSamples())
    writeFileSync(join(workDir, "robot-arm-link.step"), "my own part")
    const opened = await sampleOf(session, "robot-arm-link")
    expect(opened.step).toBe(join(workDir, "robot-arm-link-2.step"))
    expect(opened.study).toBe(join(workDir, "robot-arm-link-2.loadpath.json"))
    expect(session.snapshot().geometry.status).toBe("loaded")
    // Opened again from its file, the copy still finds its own part.
    const again = await ok(session, { cmd: "study.open", path: "robot-arm-link-2.loadpath.json" })
    expect((again.value as Opened).geometry).toBe("loaded")
  })

  it("says the sample is not installed when the samples folder lacks it", async () => {
    const empty = tempDir()
    const { session, workDir } = inEmptyFolder(empty)
    const error = await fail(session, { cmd: "study.sample", name: "l-bracket" })
    expect(error.code).toBe("FileNotFound")
    expect(error.message).toBe(
      `The sample l-bracket is not installed: there is no l-bracket.step in ${empty}.`,
    )
    expect(readdirSync(workDir)).toEqual([])
  })

  it("refuses a name outside the set", async () => {
    const { session } = inEmptyFolder()
    const error = await fail(session, { cmd: "study.sample", name: "l-bracket.step" })
    expect(error.code).toBe("InvalidCommand")
  })
})

describe("geometry.import of a missing file", () => {
  it("still names the path it resolved and how paths resolve", async () => {
    const { session, workDir } = inEmptyFolder()
    const error = await fail(session, { cmd: "geometry.import", path: "l-bracket.step" })
    expect(error.code).toBe("FileNotFound")
    expect(error.message).toBe(`There is no file at ${join(workDir, "l-bracket.step")}.`)
    expect(error.fix).toBe("Check the path; relative paths are resolved against the study folder.")
    expect(existsSync(join(workDir, "l-bracket.step"))).toBe(false)
  })
})
