import { readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { currentOs } from "@loadpath/packaging/os"
import { isAlive } from "@loadpath/temp"
import { Context, Effect } from "effect"

/**
 * The folders holding libomp's per-process registration files. The default is this OS's; tests
 * provide a folder of their own.
 */
export const OpenMpRegistry = Context.Reference<{ readonly dirs: readonly string[] }>(
  "@loadpath/tools/OpenMpRegistry",
  { defaultValue: () => ({ dirs: currentOs().openMpRegistryDirs }) },
)

/** `__KMP_REGISTERED_LIB_<pid>`, with `_<uid>` after it on Linux. */
const REGISTRATION = /^__KMP_REGISTERED_LIB_(\d+)(?:_\d+)?$/

/**
 * Remove the libomp registration files of processes no longer running. libomp (in Gmsh, CalculiX
 * and OpenBLAS) maps the file named for its pid when it starts, and trusts one already there. A
 * process killed while starting leaves it empty or unwritten, and the next tool to get that pid
 * dies of SIGBUS or "OMP: Error #15" before doing anything. Pids are handed out in turn, so the
 * pid the next tool gets cannot gain a new leftover between this sweep and its start.
 */
export const clearStaleOpenMpRegistrations: Effect.Effect<void> = Effect.gen(function* () {
  const { dirs } = yield* OpenMpRegistry
  yield* Effect.promise(() =>
    Promise.all(
      dirs.map(async (dir) => {
        const names = await readdir(dir).catch(() => [])
        await Promise.all(
          names.map(async (name) => {
            const pid = REGISTRATION.exec(name)?.[1]
            if (pid === undefined || isAlive(Number(pid))) return
            await rm(join(dir, name), { force: true }).catch(() => undefined)
          }),
        )
      }),
    ),
  )
})
