import { type StopSignal, currentOs } from "@loadpath/packaging/os"
import { Duration, Effect, Exit, Runtime, Scope } from "effect"
import { killLiveChildren } from "./children.ts"

/** Why a host was told to stop. */
export type StopReason = StopSignal | "stdin closed"

/** Shell convention: 128 + the signal number. Stdin closing is an ordinary end. */
const STOP_CODE: { readonly [R in StopReason]: number } = {
  SIGHUP: 129,
  SIGINT: 130,
  SIGTERM: 143,
  SIGBREAK: 149,
  "stdin closed": 0,
}

/** What a host's main sees of its own shutdown. */
export interface Host {
  /** Settles when the host is told to stop: a signal, or stdin closing once watched. */
  readonly stopped: Promise<StopReason>
  /**
   * Run `action` when the host is told to stop, before it exits: cancel a run, close a server.
   * Actions run together; returns the function that removes this one.
   */
  readonly onStop: (action: () => unknown) => () => void
  /** Also stop when stdin closes: an MCP client that went away. */
  readonly stopWhenStdinCloses: () => void
  /**
   * What lives as long as the host (a session's scratch folder): closed once main and the stop
   * actions have finished, whether main returned or the host was stopped.
   */
  readonly scope: Scope.Scope
}

export interface HostOptions {
  /** How long the stop actions and main get to finish once told to stop. Default 10 seconds. */
  readonly grace?: Duration.Input
  /** How the process ends after a stop; Electron passes app.exit. Default process.exit. */
  readonly exit?: (code: number) => void
}

/**
 * Run a host's main (the CLI, the desktop app) as the root fiber. The OS's stop signals (SIGINT,
 * SIGTERM and SIGHUP; on Windows SIGINT, SIGBREAK and SIGHUP) and stdin closing, when asked, interrupt it: the stop actions run, main gets `grace` to
 * finish, and any tool process still alive is killed before the process exits. A second
 * signal skips the wait. Main's own exit code stands when it finished; otherwise 128 + signal.
 */
export const runHost = (main: (host: Host) => Promise<number>, options: HostOptions = {}): void => {
  const exit = options.exit ?? ((code: number) => process.exit(code))
  const signals = currentOs().stopSignals
  const grace = Duration.fromInputUnsafe(options.grace ?? "10 seconds")
  const actions = new Set<() => unknown>()
  let reason: StopReason | null = null
  let markStopped!: (r: StopReason) => void
  const stopped = new Promise<StopReason>((resolve) => {
    markStopped = resolve
  })
  let interruptRoot: (() => void) | null = null
  const scope = Scope.makeUnsafe()
  const request = (r: StopReason): void => {
    if (reason !== null) {
      // Told twice: stop waiting.
      killLiveChildren()
      exit(STOP_CODE[r])
      return
    }
    reason = r
    markStopped(r)
    interruptRoot?.()
  }
  const host: Host = {
    scope,
    stopped,
    onStop: (action) => {
      actions.add(action)
      return () => {
        actions.delete(action)
      }
    },
    stopWhenStdinCloses: () => {
      // "end" and "close" both fire; either one is the client going away, once.
      let closed = false
      const onClose = () => {
        if (closed) return
        closed = true
        request("stdin closed")
      }
      process.stdin.once("end", onClose)
      process.stdin.once("close", onClose)
    },
  }

  let code: number | null = null
  const root = Effect.suspend(() => {
    const done = main(host).then((c) => {
      code = c
      return c
    })
    const finishing = Effect.promise(async () => {
      await Promise.allSettled([...actions].map((action) => Promise.resolve().then(action)))
      await done.catch(() => undefined)
    }).pipe(Effect.timeoutOption(grace), Effect.asVoid)
    return Effect.promise(() => done).pipe(
      // A tool still alive after the grace is killed before the scope closes: closing a session
      // waits for its job, and its scratch folder goes only once nothing writes in it.
      Effect.onInterrupt(() => finishing.pipe(Effect.andThen(Effect.sync(killLiveChildren)))),
      Effect.ensuring(Scope.close(scope, Exit.void)),
    )
  })

  Runtime.makeRunMain(({ fiber }) => {
    interruptRoot = () => fiber.interruptUnsafe(fiber.id)
    const listeners = signals.map((signal) => [signal, () => request(signal)] as const)
    for (const [signal, listener] of listeners) process.on(signal, listener)
    fiber.addObserver((result) => {
      for (const [signal, listener] of listeners) process.removeListener(signal, listener)
      killLiveChildren()
      // A crash in main, not a stop that outlasted its grace.
      const failed = result._tag === "Failure" && code === null && reason === null
      if (failed) process.stderr.write(`${String(result.cause)}\n`)
      const final = code ?? (reason === null ? 1 : STOP_CODE[reason])
      if (reason !== null || failed) exit(final)
      else process.exitCode = final
    })
  })(root, { disableErrorReporting: true })
}

/**
 * For scripts with no root fiber (the benchmark runners): on a stop signal, kill every tool
 * process still alive and exit with 128 + signal. Exit handlers still run.
 */
export const exitOnSignals = (): void => {
  for (const signal of currentOs().stopSignals)
    process.once(signal, () => {
      killLiveChildren()
      process.exit(STOP_CODE[signal])
    })
}
