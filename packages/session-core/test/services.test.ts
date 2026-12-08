import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect"
import {
  Blobs,
  Mesher,
  Renderer,
  type SessionServices,
  makeSession,
  NOTHING_PRIVATE,
} from "../src/index.ts"
import { stubSolver } from "./memory.ts"

/*
 * The session core against stub host services: what a host's service says must reach the reply
 * in the host's own words, whichever host it is.
 */

const maya = { kind: "human", name: "Maya" } as const

const unused = (what: string) => () => Effect.die(new Error(`${what} is not part of this test`))

/** A host whose disk refuses every write the way Node reports EACCES. */
const readOnlyDisk: Layer.Layer<SessionServices> = Layer.mergeAll(
  Layer.succeed(
    FileSystem.FileSystem,
    FileSystem.makeNoop({
      makeDirectory: () => Effect.void,
      writeFile: (path) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "writeFile",
            pathOrDescriptor: path,
            cause: new Error(`EACCES: permission denied, open '${path}'`),
          }),
        ),
    }),
  ),
  Path.layer,
  Blobs.layer,
  Layer.succeed(Mesher, { importPart: unused("importing"), healPart: unused("healing") }),
  stubSolver(),
  Layer.succeed(Renderer, {
    setup: () => {
      throw new Error("drawing is not part of this test")
    },
  }),
)

describe("session core on stub services", () => {
  it.effect("reports a refused write with the host's own message", () =>
    Effect.gen(function* () {
      const session = yield* makeSession({
        workDir: "/study",
        scratchDir: "/scratch",
        sweepLimit: 25,
        allowedRoots: [],
        samplesDir: "/no-samples",
        recovery: null,
        privacy: () => NOTHING_PRIVATE,
      })
      const reply = yield* Effect.promise(() =>
        session.execute({ cmd: "study.save", path: "out/bracket.loadpath.json" }, maya),
      )
      expect(reply).toMatchObject({
        ok: false,
        error: {
          code: "WriteFailed",
          // The study is written beside its file first, then renamed over it: the host names that.
          message: expect.stringMatching(
            /^Could not write \/study\/out\/bracket\.loadpath\.json: EACCES: permission denied, open '\/study\/out\/bracket\.loadpath\.json\.\w+\.tmp'\.$/,
          ),
          fix: "Choose a folder you can write to.",
        },
      })
    }).pipe(Effect.provide(readOnlyDisk)),
  )
})
