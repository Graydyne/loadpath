import { spawn, type ChildProcess } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect, Exit, Schema } from "effect"
import { resolveTool } from "./tools.ts"
import type { MesherError, MesherErrorCode } from "./types.ts"

const BUNDLED_HELPERS = join(dirname(fileURLToPath(import.meta.url)), "..", "python")
/**
 * Folder holding the Python helpers: LOADPATH_GMSH_HELPERS when set, else this package's own
 * python/. Read on every run, so a host (the packaged app) can set it after this module loads.
 */
const helpersDir = (): string => {
  const override = process.env["LOADPATH_GMSH_HELPERS"]
  return override === undefined || override === "" ? BUNDLED_HELPERS : override
}
const LOG_TAIL_LINES = 30

/**
 * One kind of helper run: its script, its time limit, and what running out of time means. The
 * timeout error comes only from here, so an import timeout cannot carry meshing advice.
 */
export interface HelperJob {
  readonly script: "import_step.py" | "mesh_step.py"
  readonly timeoutMs: number
  readonly timeoutCode: Extract<MesherErrorCode, "ImportTimeout" | "MeshTimeout">
  /** What did not finish, as the subject of "... did not finish within N s." */
  readonly task: string
  readonly timeoutFix: string
}

export const IMPORT_JOB: HelperJob = {
  script: "import_step.py",
  timeoutMs: 120_000,
  timeoutCode: "ImportTimeout",
  task: "Importing the STEP file",
  timeoutFix:
    "Import does not depend on any mesh or study setting, so retrying unchanged will not help. " +
    "The geometry is unusually hard for OpenCASCADE (often many tiny or degenerate faces): heal " +
    "or simplify the part in CAD, re-export it as STEP AP214 or AP242, and import it again. If " +
    "it still times out, report the file.",
}

export const MESH_JOB: HelperJob = {
  script: "mesh_step.py",
  timeoutMs: 900_000,
  timeoutCode: "MeshTimeout",
  task: "Meshing the part",
  timeoutFix:
    "Use a coarser global mesh size or fewer and larger local refinements, then run the study again.",
}

export const mesherError = (
  code: MesherErrorCode,
  message: string,
  fix: string,
  details?: string,
): MesherError =>
  details === undefined
    ? { _tag: "MesherError", code, message, fix }
    : { _tag: "MesherError", code, message, fix, details }

const HelperErrorCode = Schema.Literals([
  "FileNotFound",
  "GeometryImportFailed",
  "NoSolid",
  "TessellationFailed",
  "MeshingFailed",
  "UnknownFace",
  "BadRequest",
  "HelperCrashed",
])

const Envelope = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: Schema.Unknown }),
  Schema.Struct({
    ok: Schema.Literal(false),
    error: Schema.Struct({ code: HelperErrorCode, message: Schema.String, fix: Schema.String }),
  }),
])
const decodeEnvelope = Schema.decodeUnknownExit(Envelope)

const tail = (log: string): string => log.trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n")

interface RawRun {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
  readonly timedOut: boolean
}

/** Children still running, killed when Node exits (normally or on an uncaught error) so none is orphaned. A server that handles SIGTERM should call process.exit() to trigger this. */
const running = new Set<ChildProcess>()
process.on("exit", () => {
  for (const child of running) child.kill("SIGKILL")
})

const run = (python: string, script: string, input: string, timeoutMs: number) =>
  Effect.callback<RawRun, MesherError>((resume, signal) => {
    const dir = helpersDir()
    const child = spawn(python, [join(dir, script)], {
      cwd: dir,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    })
    let stdout = ""
    let stderr = ""
    running.add(child)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, timeoutMs)
    const onAbort = () => child.kill("SIGKILL")
    signal.addEventListener("abort", onAbort, { once: true })
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk))
    child.on("error", (error) => {
      running.delete(child)
      clearTimeout(timer)
      resume(
        Effect.fail(
          mesherError(
            "ToolMissing",
            `Could not start Python at ${python}: ${error.message}`,
            "Run scripts/setup-tools.sh to install the native tools, or set LOADPATH_PYTHON.",
          ),
        ),
      )
    })
    child.on("close", (exitCode) => {
      running.delete(child)
      clearTimeout(timer)
      signal.removeEventListener("abort", onAbort)
      resume(Effect.succeed({ stdout, stderr, exitCode, timedOut }))
    })
    child.stdin.end(input)
  })

/** Run one Python helper: send `request` as JSON, return its decoded `value`. */
export const runHelper = <A>(
  job: HelperJob,
  request: unknown,
  response: Schema.Codec<A, unknown>,
): Effect.Effect<A, MesherError> =>
  Effect.gen(function* () {
    const { script } = job
    const python = resolveTool("python", "LOADPATH_PYTHON")
    if (python === undefined) {
      return yield* Effect.fail(
        mesherError(
          "ToolMissing",
          "Python with the gmsh module was not found.",
          "Run scripts/setup-tools.sh to install the native tools, or set LOADPATH_PYTHON.",
        ),
      )
    }
    const raw = yield* run(python, script, JSON.stringify(request), job.timeoutMs)
    if (raw.timedOut) {
      return yield* Effect.fail(
        mesherError(
          job.timeoutCode,
          `${job.task} did not finish within ${formatSeconds(job.timeoutMs)} s.`,
          job.timeoutFix,
          tail(raw.stderr),
        ),
      )
    }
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
        mesherError(body.error.code, body.error.message, body.error.fix, tail(raw.stderr)),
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
