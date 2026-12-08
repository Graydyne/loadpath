import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { type ToolServices, Tools, runProcess } from "@loadpath/tools"
import { Effect, Exit, Schema } from "effect"
import { FaceIdSchema } from "@loadpath/contracts"
import type { FaceId, MesherError, MesherErrorCode } from "./types.ts"

/** This package's own python/, for when the session's Tools name no helpers folder. */
const BUNDLED_HELPERS = join(dirname(fileURLToPath(import.meta.url)), "..", "python")
const LOG_TAIL_LINES = 30

/**
 * One kind of helper run: its script, its time limit, and what running out of time means. The
 * timeout error comes only from here, so an import timeout cannot carry meshing advice.
 */
export interface HelperJob {
  readonly script: "import_step.py" | "mesh_step.py" | "heal_step.py" | "versions.py"
  readonly timeoutMs: number
  readonly timeoutCode: Extract<MesherErrorCode, "ImportTimeout" | "MeshTimeout">
  /** What did not finish, as the subject of "... did not finish within N s." */
  readonly task: string
  /**
   * What to do, given the stage the helper last announced (a "stage: ..." line on stderr), or
   * null when it announced none.
   */
  readonly timeoutFix: (stage: string | null) => string
  /** What to do when the helper held more memory than its cap and was stopped. */
  readonly memoryFix: string
}

/** The stage a helper's stderr last announced with "stage: <what it is doing>". */
const lastStage = (stderr: string): string | null =>
  stderr
    .split("\n")
    .flatMap((line) =>
      line.startsWith(STAGE_PREFIX) ? [line.slice(STAGE_PREFIX.length).trim()] : [],
    )
    .at(-1) ?? null
const STAGE_PREFIX = "stage: "

const READING_STAGE = "reading the STEP file"

/** Seconds an import gets: 120 s up to 1 MB of STEP, and 30 s for each further MB, up to 900 s. */
const IMPORT_BASE_MS = 120_000
const IMPORT_MS_PER_MB = 30_000
const IMPORT_MAX_MS = 900_000

/**
 * The import job for a STEP file of `fileBytes`. A 25 MB aircraft (the NASA CRM) reads in seconds
 * but takes minutes to describe and check; a fixed 120 s timed it out.
 */
export const importJob = (fileBytes: number): HelperJob => ({
  script: "import_step.py",
  timeoutMs: Math.min(
    IMPORT_MAX_MS,
    IMPORT_BASE_MS + IMPORT_MS_PER_MB * Math.max(0, Math.ceil(fileBytes / 1_000_000) - 1),
  ),
  timeoutCode: "ImportTimeout",
  task: "Importing the STEP file",
  memoryFix:
    "Close other programs to free memory, or import one part or a section of the model at a time.",
  timeoutFix: (stage) =>
    stage === null || stage === READING_STAGE
      ? "OpenCASCADE could not read the file in time, so retrying unchanged will not help. Simplify " +
        "the part in CAD (or split an assembly), re-export it as STEP AP214 or AP242, and import it again."
      : `OpenCASCADE read the file; Loadpath's own processing ran out of time while ${stage}. ` +
        "The part is not at fault: report the file. Importing a single part or a section of the " +
        "model is quicker.",
})

export const MESH_JOB: HelperJob = {
  script: "mesh_step.py",
  timeoutMs: 900_000,
  timeoutCode: "MeshTimeout",
  task: "Meshing the part",
  memoryFix:
    "Use a coarser global mesh size, and refine locally where the stress matters instead of shrinking the whole mesh.",
  timeoutFix: () =>
    "Use a coarser global mesh size or fewer and larger local refinements, then run the study again.",
}

export const HEAL_JOB: HelperJob = {
  script: "heal_step.py",
  timeoutMs: 300_000,
  timeoutCode: "ImportTimeout",
  task: "Healing the STEP file",
  memoryFix: "Close other programs to free memory, or keep the part as imported.",
  timeoutFix: () =>
    "Healing ran out of time on this part. Keep the part as imported, or repair it in CAD and import it again.",
}

export const VERSIONS_JOB: HelperJob = {
  script: "versions.py",
  timeoutMs: 60_000,
  timeoutCode: "ImportTimeout",
  task: "Asking Gmsh its version",
  memoryFix: "Check that LOADPATH_PYTHON starts a Python with the gmsh module.",
  timeoutFix: () => "Check that LOADPATH_PYTHON starts a Python with the gmsh module.",
}

export const mesherError = (
  code: MesherErrorCode,
  message: string,
  fix: string,
  details?: string,
  faces: readonly FaceId[] = [],
): MesherError => ({
  _tag: "MesherError",
  code,
  message,
  fix,
  ...(details === undefined ? {} : { details }),
  ...(faces.length === 0 ? {} : { faces }),
})

const HelperErrorCode = Schema.Literals([
  "FileNotFound",
  "GeometryImportFailed",
  "NoSolid",
  "TessellationFailed",
  "MeshingFailed",
  "HealFailed",
  "UnknownFace",
  "BadRequest",
  "HelperCrashed",
  "MeshTooLarge",
])

const Envelope = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: Schema.Unknown }),
  Schema.Struct({
    ok: Schema.Literal(false),
    error: Schema.Struct({
      code: HelperErrorCode,
      message: Schema.String,
      fix: Schema.String,
      faces: Schema.optionalKey(Schema.Array(FaceIdSchema)),
    }),
  }),
])
const decodeEnvelope = Schema.decodeUnknownExit(Envelope)

const tail = (log: string): string => log.trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n")

const pythonMissing = (message: string, details?: string) =>
  mesherError(
    "ToolMissing",
    message,
    "Run scripts/setup-tools.sh to install the native tools, or set LOADPATH_PYTHON.",
    details,
  )

/**
 * A helper that died without a reply (a signal, or an exit with no response). Inside
 * OpenCASCADE's STEP reader that is the file's doing (NIST FTC-08's AP242 tessellated file kills
 * it), not a Loadpath bug.
 */
const died = (script: string, how: string, stderr: string): MesherError =>
  lastStage(stderr) === READING_STAGE
    ? mesherError(
        "GeometryImportFailed",
        `OpenCASCADE crashed while reading the STEP file (${how}).`,
        "Re-export the part from CAD as STEP AP214 or AP242 with B-rep geometry (not tessellated or PMI-only), then import it again.",
        tail(stderr),
      )
    : mesherError(
        "HelperCrashed",
        `The Gmsh helper ${script} crashed (${how}).`,
        "Check the helper log in `details` and report the file if it repeats.",
        tail(stderr),
      )

/** Run one Python helper: send `request` as JSON, return its decoded `value`. */
export const runHelper = <A>(
  job: HelperJob,
  request: unknown,
  response: Schema.Codec<A, unknown>,
  /** Memory the helper may hold, below the machine's cap for a tool (`meshLimits`). */
  memoryLimitBytes?: number,
): Effect.Effect<A, MesherError, ToolServices> =>
  Effect.gen(function* () {
    const { script } = job
    const tools = yield* Tools
    const python = tools.python
    if (python === null) {
      return yield* Effect.fail(pythonMissing("Python with the gmsh module was not found."))
    }
    const dir = tools.gmshHelpers ?? BUNDLED_HELPERS
    const raw = yield* runProcess(
      {
        command: python,
        args: [join(dir, script)],
        cwd: dir,
        env: { PYTHONDONTWRITEBYTECODE: "1" },
        stdin: JSON.stringify(request),
        ...(memoryLimitBytes === undefined ? {} : { memoryLimitBytes }),
      },
      {
        after: job.timeoutMs,
        onTimeout: (printed) => {
          const stage = lastStage(printed.stderr)
          const where = stage === null ? "" : `; it stopped while ${stage}`
          return mesherError(
            job.timeoutCode,
            `${job.task} did not finish within ${formatSeconds(job.timeoutMs)} s${where}.`,
            job.timeoutFix(stage),
            tail(printed.stderr),
          )
        },
      },
    ).pipe(
      Effect.catchTags({
        MemoryLimitExceeded: (e) =>
          Effect.fail(
            mesherError(
              "OutOfMemory",
              `${job.task} was stopped: ${e.reason}.`,
              job.memoryFix,
              tail(e.printed.stderr),
            ),
          ),
        // Missing only when it never started: one stopped before printing anything (a slow
        // start on a busy machine, then a signal) ran, and installing the tools would not help.
        ProcessNotStarted: (e) =>
          Effect.fail(pythonMissing(`Could not start Python at ${python}: ${e.reason}`)),
        ProcessFailed: (e) => Effect.fail(died(script, e.reason, e.stderr)),
      }),
    )
    if (raw.stderr.includes("No module named 'gmsh'")) {
      return yield* Effect.fail(
        mesherError(
          "ToolMissing",
          `${python} does not have the gmsh module.`,
          "Run scripts/setup-tools.sh, or set LOADPATH_PYTHON to the Python in .tools/env/bin.",
          tail(raw.stderr),
        ),
      )
    }
    const parsed = parseJson(raw.stdout)
    const envelope = decodeEnvelope(parsed)
    if (Exit.isFailure(envelope)) {
      if (lastStage(raw.stderr) === READING_STAGE) {
        return yield* Effect.fail(died(script, `exit code ${String(raw.exitCode)}`, raw.stderr))
      }
      return yield* Effect.fail(
        mesherError(
          "ProtocolError",
          `The Gmsh helper ${script} exited (code ${String(raw.exitCode)}) without a valid response.`,
          "Check the helper log in `details`; this is a bug if the tools are installed correctly.",
          tail(raw.stderr),
        ),
      )
    }
    const body = envelope.value
    if (!body.ok) {
      return yield* Effect.fail(
        mesherError(
          body.error.code,
          body.error.message,
          body.error.fix,
          tail(raw.stderr),
          body.error.faces,
        ),
      )
    }
    const value = Schema.decodeUnknownExit(response)(body.value)
    if (Exit.isFailure(value)) {
      return yield* Effect.fail(
        mesherError(
          "ProtocolError",
          `The Gmsh helper ${script} returned a response of the wrong shape.`,
          "The TypeScript wrapper and the Python helper disagree; this is a bug.",
          String(value.cause),
        ),
      )
    }
    return value.value
  })

const formatSeconds = (ms: number): string => String(Math.round(ms / 100) / 10)

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
