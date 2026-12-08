import { type Version, VersionSchema } from "@loadpath/contracts"
import { Tools, runProcess } from "@loadpath/tools"
import { Effect, Option, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { binaryKey } from "./binary.ts"

const decodeVersion = Schema.decodeUnknownOption(VersionSchema)

/** The release in `ccx -v` output ("This is Version 2.24"), or null when it names none. */
export const parseCcxVersion = (output: string): Version | null =>
  Option.getOrNull(decodeVersion(/Version\s+(\d+(?:\.\d+)*)/.exec(output)?.[1]))

const cache = new Map<string, Version | null>()

/**
 * The release of the ccx the session's Tools name, for the toolchain stamp: `ccx -v`, once per
 * binary (`binaryKey`); null when there is no ccx or it prints no release. It cannot fail: the
 * stamp only records what the tools say, so a probe never decides whether a run happens.
 */
export const ccxVersion: Effect.Effect<
  Version | null,
  never,
  Tools | ChildProcessSpawner.ChildProcessSpawner
> = Effect.gen(function* () {
  const { ccx } = yield* Tools
  if (ccx === null) return null
  const key = yield* binaryKey(ccx)
  if (key === null) return null
  const known = cache.get(key)
  if (known !== undefined) return known
  const out = yield* runProcess(
    { command: ccx, args: ["-v"], cwd: "." },
    { after: "30 seconds", onTimeout: () => "timeout" as const },
  ).pipe(Effect.option)
  // A run that did not finish (timed out on a loaded machine, could not start) says nothing about
  // the binary: answered, never kept.
  if (Option.isNone(out)) return null
  const version = parseCcxVersion(out.value.stdout + out.value.stderr)
  cache.set(key, version)
  return version
})
