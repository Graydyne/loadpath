// A host for host.test.ts: starts a sleeping tool, then waits to be stopped.
//   cooperative: its stop action interrupts the tool's fiber (the normal path)
//   stubborn:    it ignores the stop, so only the last-resort kill can end the tool
import { Effect, Fiber } from "effect"
import { ProcessLayer, runHost, runProcess } from "../../src/index.ts"

const [mode = "cooperative", marker = "29.1"] = process.argv.slice(2)

runHost(
  async (host) => {
    const tool = Effect.runFork(
      runProcess(
        { command: "/bin/sh", args: ["-c", `exec sleep ${marker}`], cwd: "/" },
        { after: "60 seconds", onTimeout: () => "too slow" },
      ).pipe(Effect.provide(ProcessLayer)),
    )
    if (mode === "cooperative") host.onStop(() => Effect.runPromise(Fiber.interrupt(tool)))
    process.stdout.write("ready\n")
    await host.stopped
    if (mode === "stubborn") await new Promise(() => undefined)
    return 0
  },
  { grace: "500 millis" },
)
