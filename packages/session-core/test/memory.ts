import { Effect, FileSystem, Layer, Path, PlatformError } from "effect"
import { Blobs, Mesher, Renderer, type SessionServices, Solver } from "../src/index.ts"

/* An in-memory disk and stand-in services for session tests that neither mesh nor solve. */

const unused = (what: string) => () => Effect.die(new Error(`${what} is not part of this test`))

/**
 * A Solver for tests that neither mesh nor solve. Every stub Solver is made here, so a method
 * added to the service breaks one place, not every test file.
 */
export const stubSolver = (over: Partial<Solver["Service"]> = {}) =>
  Layer.succeed(Solver, {
    solve: unused("solving"),
    mesh: unused("meshing"),
    restore: () => {
      throw new Error("restoring kept results is not part of this test")
    },
    meshProblems: () => [],
    toolVersions: Effect.die(new Error("tool versions are not part of this test")),
    ...over,
  })

export interface MemoryDisk {
  readonly files: Map<string, string>
  readonly layer: Layer.Layer<SessionServices>
}

/**
 * A disk held in a Map. With `slowWrites`, a write yields one macrotask before it lands, as a real
 * disk write does, so commands can arrive while it is in flight.
 */
export const memoryDisk = (opts: { readonly slowWrites?: boolean } = {}): MemoryDisk => {
  const files = new Map<string, string>()
  const land = (path: string, text: string) => Effect.sync(() => void files.set(path, text))
  const later = Effect.promise(() => new Promise<void>((r) => setTimeout(r, 0)))
  const layer = Layer.mergeAll(
    Layer.succeed(
      FileSystem.FileSystem,
      FileSystem.makeNoop({
        makeDirectory: () => Effect.void,
        exists: (path) => Effect.succeed(files.has(path)),
        remove: (path) => Effect.sync(() => void files.delete(path)),
        writeFile: (path, bytes) => {
          const write = land(path, new TextDecoder().decode(bytes))
          return opts.slowWrites === true ? later.pipe(Effect.andThen(write)) : write
        },
        writeFileString: (path, text) => land(path, text),
        // A study is written beside its file, then renamed over it (writeAtomically).
        rename: (from, to) =>
          Effect.sync(() => {
            const text = files.get(from)
            if (text === undefined) return
            files.delete(from)
            files.set(to, text)
          }),
        readFileString: (path) => {
          const text = files.get(path)
          return text === undefined
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "NotFound",
                  module: "FileSystem",
                  method: "readFileString",
                  pathOrDescriptor: path,
                }),
              )
            : Effect.succeed(text)
        },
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
  return { files, layer }
}
