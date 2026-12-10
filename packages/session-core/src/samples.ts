import {
  type LoadpathError,
  SAMPLES,
  type SampleFiles,
  type SampleOpened,
  type StudySample,
  loadpathError,
  SampleOpenedSchema,
} from "@loadpath/contracts"
import { checkStudy, parseStudy, serializeStudy } from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { installStudy, loadStudy } from "./files.ts"
import { writeBytes } from "./write.ts"
import { startJob } from "./jobs.ts"
import { resolveWrite } from "./paths.ts"
import { importAt } from "./setup.ts"
import { type Call, type Core, type Outcome, attempt } from "./state.ts"

/*
 * study.sample: copy a sample from the bundled samples folder (config.samplesDir) into the study
 * folder, then import its part, or open its ready-to-run study. The copies are the person's: a
 * file of the same name is reused only when it is the same bytes, and never overwritten.
 */

const notInstalled = (core: Core, name: string, file: string): LoadpathError =>
  loadpathError(
    "FileNotFound",
    `The sample ${name} is not installed: there is no ${file} in ${core.config.samplesDir}.`,
    "Reinstall Loadpath, or import a STEP file of your own.",
  )

/** A file's bytes, or null when there is none. */
const bytesAt = (core: Core, path: string): Promise<Uint8Array | null> =>
  attempt(core.platform.files.readFile(path).pipe(Effect.orElseSucceed(() => null))).then((r) =>
    Result.isSuccess(r) ? r.success : null,
  )

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.byteLength === b.byteLength && a.every((x, i) => x === b[i])

/** The sample's files as bytes, with the study's part renamed when the copy's name differs. */
interface Copy {
  readonly name: string
  readonly bytes: Uint8Array
}

/**
 * The copies' names: the sample's own, else "<stem>-2", "<stem>-3", ... the first where every
 * file is either missing or already these bytes.
 */
const placeCopies = async (
  core: Core,
  files: SampleFiles,
  step: Uint8Array,
  study: string | null,
  call: Call,
): Promise<Outcome<{ step: string; study: string | null; writes: Copy[] }>> => {
  const stem = files.step.replace(/\.step$/, "")
  for (let n = 1; ; n++) {
    const base = n === 1 ? stem : `${stem}-${n}`
    const stepName = `${base}.step`
    const stepPath = await resolveWrite(core, stepName, call.author)
    if (Result.isFailure(stepPath)) return Result.fail(stepPath.failure)
    const copies: Copy[] = [{ name: stepPath.success, bytes: step }]
    let studyPath: string | null = null
    if (study !== null) {
      const target = await resolveWrite(core, `${base}.loadpath.json`, call.author)
      if (Result.isFailure(target)) return Result.fail(target.failure)
      studyPath = target.success
      const text = n === 1 ? Result.succeed(study) : renamePart(study, stepName)
      if (Result.isFailure(text)) return Result.fail(text.failure)
      copies.push({ name: studyPath, bytes: new TextEncoder().encode(text.success) })
    }
    const free = await Promise.all(
      copies.map(async (c) => {
        const there = await bytesAt(core, c.name)
        return there === null ? "missing" : same(there, c.bytes) ? "same" : "taken"
      }),
    )
    if (free.every((f) => f !== "taken")) {
      const writes = copies.filter((_, i) => free[i] === "missing")
      return Result.succeed({ step: stepPath.success, study: studyPath, writes })
    }
  }
}

/** The study text with its part's file name changed to `stepName`. */
const renamePart = (text: string, stepName: string): Outcome<string> =>
  Result.map(parseStudy(text), (study) =>
    serializeStudy(
      study.geometry.status === "none"
        ? study
        : {
            ...study,
            geometry: { ...study.geometry, source: { ...study.geometry.source, path: stepName } },
          },
    ),
  )

export const openSample = (
  core: Core,
  command: StudySample,
  call: Call,
): Promise<Outcome<SampleOpened>> => {
  const files: SampleFiles = SAMPLES[command.name]
  const paths = core.platform.path
  return startJob(core, {
    kind: files.study === null ? "import" : "open",
    answers: Schema.is(SampleOpenedSchema),
    key: `sample:${command.name}`,
    call,
    work: async (): Promise<Outcome<SampleOpened>> => {
      const bundled = (file: string) => paths.join(core.config.samplesDir, file)
      const step = await bytesAt(core, bundled(files.step))
      if (step === null) return Result.fail(notInstalled(core, command.name, files.step))
      let study: string | null = null
      if (files.study !== null) {
        const bytes = await bytesAt(core, bundled(files.study))
        if (bytes === null) return Result.fail(notInstalled(core, command.name, files.study))
        study = new TextDecoder().decode(bytes)
      }
      const placed = await placeCopies(core, files, step, study, call)
      if (Result.isFailure(placed)) return Result.fail(placed.failure)
      for (const w of placed.success.writes) {
        const written = await writeBytes(core, w.name, w.bytes)
        if (Result.isFailure(written)) return Result.fail(written.failure)
      }
      const { step: stepPath, study: studyPath } = placed.success
      if (studyPath === null) {
        const imported = await importAt(
          core,
          { cmd: "geometry.import", path: stepPath },
          stepPath,
          call,
        )
        if (Result.isFailure(imported)) return Result.fail(imported.failure)
        // The study the import committed, not whatever is present by now.
        const problems = checkStudy(imported.success.study)
        return Result.succeed({ sample: command.name, step: stepPath, study: null, problems })
      }
      const loaded = await loadStudy(core, studyPath, studyPath, "loadpath")
      if (Result.isFailure(loaded)) return Result.fail(loaded.failure)
      // The part did not load: the sample is broken, so say so rather than open half of it.
      const note = loaded.success.geometryNote
      if (note !== null)
        return Result.fail(
          loadpathError(
            "GeometryImportFailed",
            note,
            "Reinstall Loadpath, or import a STEP file of your own.",
          ),
        )
      const opened = installStudy(
        core,
        loaded.success,
        { type: "opened", file: { path: studyPath, chosenBy: call.author.kind } },
        call.events,
      )
      return Result.succeed({
        sample: command.name,
        step: stepPath,
        study: studyPath,
        problems: opened.problems,
      })
    },
  })
}
