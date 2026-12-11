import { NodeChildProcessSpawner, NodeFileSystem, NodePath } from "@effect/platform-node"
import { type Os, currentOs } from "@loadpath/packaging/os"
import { Context, Data, Duration, Effect, Layer, type PlatformError, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { trackChild } from "./children.ts"
import { clearStaleOpenMpRegistrations } from "./openmp.ts"

/** One run of a native tool. */
export interface ProcessSpec {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  /** Added to this process's environment. */
  readonly env?: Readonly<Record<string, string>>
  /** Written to the tool's stdin, which is then closed. Without it stdin is closed at once. */
  readonly stdin?: string
  /**
   * Bytes of memory this run may hold (its process group's footprint), when the caller knows it
   * needs less than the machine's cap (`ToolMemory`). It can only lower that cap, never raise it.
   */
  readonly memoryLimitBytes?: number
  /** Called with each piece of stdout as it arrives (a solver's progress lines). */
  readonly onStdout?: (chunk: string) => void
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

/** The tool could not be started: it is missing or not executable. */
export class ProcessNotStarted extends Data.TaggedError("ProcessNotStarted")<{
  readonly command: string
  readonly reason: string
}> {}

/**
 * The tool started, then ended without an exit code (killed by a signal: a crash, or another
 * program stopping it) or its pipes failed. It may have printed nothing, if it was stopped early.
 */
export class ProcessFailed extends Data.TaggedError("ProcessFailed")<{
  readonly command: string
  readonly reason: string
  /** What the process printed to stderr before it failed; empty when it was stopped early. */
  readonly stderr: string
}> {}

/** The tool held more memory than its cap allows, so it was killed. */
export class MemoryLimitExceeded extends Data.TaggedError("MemoryLimitExceeded")<{
  readonly command: string
  /** The footprint of its process group at the sample that passed the cap. */
  readonly footprintBytes: number
  readonly limitBytes: number
  readonly reason: string
  /** What the tool printed before it was killed. */
  readonly printed: ProcessText
}> {}

/** Physical memory a tool may hold: this share of RAM, at most. */
const MACHINE_SHARE = 0.75
/** ...and at most what was available when it started plus this share of RAM, swapped or compressed. */
const OVERCOMMIT_SHARE = 0.25

/**
 * The most memory one tool child may hold on this machine: three quarters of physical memory,
 * and on a busy machine no more than what is available plus a quarter of physical memory. Past
 * that macOS compresses and swaps until the whole machine stalls (a mesh at 105 GB on a 64 GB
 * Mac filled its 64 GB of swap); below it a solve PaStiX is allowed to run (at most 60% of RAM by
 * `chooseSolver`'s estimate) still fits on an idle machine.
 */
export const machineToolMemoryLimit = (os: Os): number => {
  const total = os.totalMemory()
  const available = os.availableMemory()
  const share = MACHINE_SHARE * total
  return available === null ? share : Math.min(share, available + OVERCOMMIT_SHARE * total)
}

/**
 * The memory cap every tool child runs under, and how often its footprint is sampled. The default
 * is the machine's cap, worked out when each tool starts; tests provide a small one.
 */
export const ToolMemory = Context.Reference<{
  readonly limitBytes: () => number
  readonly sampleEvery: Duration.Input
}>("@loadpath/tools/ToolMemory", {
  defaultValue: () => ({
    limitBytes: () => machineToolMemoryLimit(currentOs()),
    sampleEvery: "1 second",
  }),
})

const formatGb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`

/**
 * Sample the footprint of the process group `pid` leads every `every`, and fail once it passes
 * `limit`. A sample the OS will not answer is skipped, not taken as zero or as too much.
 */
const watchMemory = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  command: string,
  pid: number,
  limit: number,
  every: Duration.Input,
  printed: () => ProcessText,
): Effect.Effect<never, MemoryLimitExceeded> => {
  const probe = currentOs().footprintProbe(pid)
  const sample = spawner.string(ChildProcess.make(probe.file, [...probe.args])).pipe(
    Effect.map(probe.parse),
    Effect.orElseSucceed(() => null),
  )
  return Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(every)
      const footprint = yield* sample
      if (footprint !== null && footprint > limit) {
        return yield* Effect.fail(
          new MemoryLimitExceeded({
            command,
            footprintBytes: footprint,
            limitBytes: limit,
            reason: `it held ${formatGb(footprint)} of memory, past its cap of ${formatGb(limit)}`,
            printed: printed(),
          }),
        )
      }
    }
  })
}

/** What Node said ("spawn … ENOENT", "… receipt of signal: 'SIGTERM'"), not only which call failed. */
const whyOf = (error: PlatformError.PlatformError): string => {
  const cause = error.reason.cause
  return cause instanceof Error ? cause.message : error.message
}

/**
 * Run a tool to completion and collect its output. The process belongs to this effect's scope:
 * interrupting the effect (study.cancel, a closed connection) or reaching the deadline kills
 * it and its process group with SIGKILL and waits for it to exit, so none is left running.
 * So does holding more memory than its cap (`ToolMemory`, lowered by `spec.memoryLimitBytes`):
 * its footprint is sampled while it runs, and it fails with MemoryLimitExceeded. Before it
 * starts, killed tools' OpenMP leftovers are cleared (`clearStaleOpenMpRegistrations`).
 */
export const runProcess = <E>(
  spec: ProcessSpec,
  deadline: Deadline<E>,
): Effect.Effect<
  ProcessOutput,
  E | ProcessNotStarted | ProcessFailed | MemoryLimitExceeded,
  ChildProcessSpawner.ChildProcessSpawner
> => {
  let stdout = ""
  let stderr = ""
  const failed = (error: PlatformError.PlatformError): ProcessFailed =>
    new ProcessFailed({ command: spec.command, reason: whyOf(error), stderr })
  const run = Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const memory = yield* ToolMemory
    const limit = Math.min(memory.limitBytes(), spec.memoryLimitBytes ?? Infinity)
    yield* clearStaleOpenMpRegistrations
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
    const finished = Effect.all(
      [
        Stream.runForEach(Stream.decodeText(handle.stdout), (chunk) =>
          Effect.sync(() => {
            stdout += chunk
            spec.onStdout?.(chunk)
          }),
        ),
        Stream.runForEach(Stream.decodeText(handle.stderr), (chunk) =>
          Effect.sync(() => (stderr += chunk)),
        ),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError(failed))
    // Whichever ends first wins: the tool's exit, or the watch passing the cap, which closes the
    // scope and so kills the tool and waits for it.
    const [, , exitCode] = yield* Effect.raceFirst(
      finished,
      watchMemory(spawner, spec.command, Number(handle.pid), limit, memory.sampleEvery, () => ({
        stdout,
        stderr,
      })),
    )
    return { stdout, stderr, exitCode: Number(exitCode) }
  }).pipe(
    Effect.scoped,
    // Only the spawn is left to fail here: the run's own errors are ProcessFailed above.
    Effect.catchTag("PlatformError", (e) =>
      Effect.fail(new ProcessNotStarted({ command: spec.command, reason: whyOf(e) })),
    ),
  )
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
