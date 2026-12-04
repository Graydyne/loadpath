import { NodeChildProcessSpawner, NodeFileSystem, NodePath } from "@effect/platform-node"
import { Data, type Duration, Effect, Layer, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { trackChild } from "./children.ts"

/** One run of a native tool. */
export interface ProcessSpec {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  /** Added to this process's environment. */
  readonly env?: Readonly<Record<string, string>>
  /** Written to the tool's stdin, which is then closed. Without it stdin is closed at once. */
  readonly stdin?: string
}

/** What a tool printed, as far as it got. */
export interface ProcessText {
  readonly stdout: string
  readonly stderr: string
}

export interface ProcessOutput extends ProcessText {
  readonly exitCode: number
}

/**
 * The run's time limit and the caller's own error for running out of it, so an import timeout,
 * a mesh timeout and a solve timeout stay distinct errors with their own advice.
 */
export interface Deadline<E> {
  readonly after: Duration.Input
  readonly onTimeout: (printed: ProcessText) => E
}

/** The tool could not be started (missing, not executable) or its pipes failed. */
export class ProcessFailed extends Data.TaggedError("ProcessFailed")<{
  readonly command: string
  readonly reason: string
  /** What the process printed to stderr before it failed: empty if it never started. */
  readonly stderr: string
}> {}

/**
 * Run a tool to completion and collect its output. The process belongs to this effect's scope:
 * interrupting the effect (study.cancel, a closed connection) or reaching the deadline kills
 * it and its process group with SIGKILL and waits for it to exit, so none is left running.
 */
export const runProcess = <E>(
  spec: ProcessSpec,
  deadline: Deadline<E>,
): Effect.Effect<ProcessOutput, E | ProcessFailed, ChildProcessSpawner.ChildProcessSpawner> => {
  let stdout = ""
  let stderr = ""
  const failed = (error: { readonly message: string }) =>
    new ProcessFailed({ command: spec.command, reason: error.message, stderr })
  const run = Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner.spawn(
      ChildProcess.make(spec.command, [...spec.args], {
        cwd: spec.cwd,
        extendEnv: true,
        ...(spec.env === undefined ? {} : { env: { ...spec.env } }),
        stdin:
          spec.stdin === undefined ? "ignore" : Stream.make(new TextEncoder().encode(spec.stdin)),
        killSignal: "SIGKILL",
      }),
    )
    // Released before the spawner's own kill (finalizers run last-in, first-out), which is
    // fine: the registry only matters if the process exits before the scope can close.
    const forget = trackChild(Number(handle.pid))
    yield* Effect.addFinalizer(() => Effect.sync(forget))
    const [, , exitCode] = yield* Effect.all(
      [
        Stream.runForEach(Stream.decodeText(handle.stdout), (chunk) =>
          Effect.sync(() => (stdout += chunk)),
        ),
        Stream.runForEach(Stream.decodeText(handle.stderr), (chunk) =>
          Effect.sync(() => (stderr += chunk)),
        ),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    )
    return { stdout, stderr, exitCode: Number(exitCode) }
  }).pipe(Effect.scoped, Effect.mapError(failed))
  return Effect.timeoutOrElse(run, {
    duration: deadline.after,
    orElse: () => Effect.fail(deadline.onTimeout({ stdout, stderr })),
  })
}

/** The Node spawner `runProcess` needs; provide it once where the host builds its layers. */
export const ProcessLayer: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> =
  NodeChildProcessSpawner.layer.pipe(
    Layer.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)),
  )
