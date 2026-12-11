import { existsSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it } from "@effect/vitest"
import { tempDir } from "@loadpath/temp/testing"
import { Data, Effect } from "effect"
import { describe, expect } from "vitest"
import { OpenMpRegistry, ProcessLayer, runProcess } from "../src/index.ts"

class TooSlow extends Data.TaggedError("TooSlow") {}

/** Above any pid macOS (99999) or Linux (4194304) hands out, so never a running process. */
const DEAD_PID = 2 ** 30

describe("runProcess and OpenMP's registration files", () => {
  // libomp (in Gmsh, CalculiX and OpenBLAS) maps /tmp/__KMP_REGISTERED_LIB_<pid> when it starts.
  // One left empty by a process killed while starting crashed the next tool given that pid with
  // SIGBUS ("FS pagein error"), and one left unwritten with "OMP: Error #15".
  it.effect("removes those of processes no longer running before it starts a tool", () =>
    Effect.gen(function* () {
      const dir = tempDir()
      const file = (name: string, bytes = 0) => {
        writeFileSync(join(dir, name), Buffer.alloc(bytes))
        return join(dir, name)
      }
      const empty = file(`__KMP_REGISTERED_LIB_${DEAD_PID}`)
      const unwritten = file(`__KMP_REGISTERED_LIB_${DEAD_PID + 1}`, 1024)
      const linuxStyle = file(`__KMP_REGISTERED_LIB_${DEAD_PID + 2}_501`)
      const live = file(`__KMP_REGISTERED_LIB_${process.pid}`, 1024)
      const unrelated = file(`__KMP_REGISTERED_LIB_${DEAD_PID}.bak`)

      yield* runProcess(
        { command: "/bin/sh", args: ["-c", "exit 0"], cwd: tmpdir() },
        { after: "10 seconds", onTimeout: () => new TooSlow() },
      ).pipe(Effect.provideService(OpenMpRegistry, { dirs: [dir, join(dir, "missing")] }))

      expect([empty, unwritten, linuxStyle].filter(existsSync)).toEqual([])
      expect([live, unrelated].filter(existsSync)).toEqual([live, unrelated])
    }).pipe(Effect.provide(ProcessLayer)),
  )
})
