import { type Version, VersionSchema } from "@loadpath/contracts"
import { Tools, runProcess } from "@loadpath/tools"
import { Effect, Option, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"

const decodeVersion = Schema.decodeUnknownOption(VersionSchema)

/** The release in `ccx -v` output ("This is Version 2.24"), or null when it names none. */
export const parseCcxVersion = (output: string): Version | null =>
  Option.getOrNull(decodeVersion(/Version\s+(\d+(?:\.\d+)*)/.exec(output)?.[1]))

const cache = new Map<string, Version | null>()

/**
 * The release of the ccx the session's Tools name, for the toolchain stamp: `ccx -v`, once per
 * binary path; null when there is no ccx or it prints no release. It cannot fail: the stamp only
 * records what the tools say, so a probe never decides whether a run happens.
 */
export const ccxVersion: Effect.Effect<
  Version | null,
  never,
  Tools | ChildProcessSpawner.ChildProcessSpawner
> = Effect.gen(function* () {
  const { ccx } = yield* Tools
  if (ccx === null) return null
  const known = cache.get(ccx)
  if (known !== undefined) return known
  const out = yield* runProcess(
    { command: ccx, args: ["-v"], cwd: "." },
    { after: "30 seconds", onTimeout: () => "timeout" as const },
  ).pipe(Effect.orElseSucceed(() => ({ stdout: "", stderr: "" })))
  const version = parseCcxVersion(out.stdout + out.stderr)
  cache.set(ccx, version)
  return version
})
