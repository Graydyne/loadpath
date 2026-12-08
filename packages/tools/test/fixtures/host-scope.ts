// A host for host.test.ts that holds a temp folder in its scope and prints the folder's path.
//   finish: main returns at once
//   wait:   main waits to be stopped
import { ownedTempDirScoped } from "@loadpath/temp"
import { Effect, Scope } from "effect"
import { runHost } from "../../src/index.ts"

const [mode = "finish"] = process.argv.slice(2)

runHost(async (host) => {
  const dir = await Effect.runPromise(
    ownedTempDirScoped("loadpath-host-test-").pipe(Scope.provide(host.scope)),
  )
  process.stdout.write(`${dir}\n`)
  if (mode === "wait") await host.stopped
  return 0
})
