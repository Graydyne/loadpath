import {
  type FaceId,
  type LoadpathError,
  RUN_STAGES,
  STAGE_SHARE,
  type RunStage,
  loadpathError,
  stressCriteriaOf,
} from "@loadpath/contracts"
import {
  type BlobStore,
  Blobs,
  type ImportedGeometry,
  Mesher,
  type PublishedResults,
  Renderer,
  type SessionServices,
  type Solved,
  Solver,
  type TypedArray,
} from "@loadpath/session-core"
import { Effect, FileSystem, Layer, Path, PlatformError, Result } from "effect"
import { type BracketParams, DEFAULT_BRACKET, buildBracket } from "./bracket"
import { type MockSkin, faceTag, solveMock } from "./solve"

/*
 * The in-browser demo's services: files in memory, and a canned mesher and solver that make the
 * procedural L-bracket (bracket.ts) and its beam-model fields (solve.ts) instead of running gmsh
 * and CalculiX. Everything else is the real session core.
 */

/** What the demo cannot do without the core service, refused in the server's error shape. */
const notInDemo = (cmd: string): LoadpathError =>
  loadpathError(
    "UnsupportedFormat",
    `The in-browser demo cannot run ${cmd}.`,
    "Start the core service with `loadpath serve` (or use the desktop app) and reload without ?mock=1.",
  )

/** Files kept in memory for the life of the session (study.save, study.open, report.export). */
const memoryFiles = (): FileSystem.FileSystem => {
  const files = new Map<string, string>()
  return FileSystem.makeNoop({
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
    writeFileString: (path, text) => Effect.sync(() => void files.set(path, text)),
    writeFile: (path, bytes) =>
      Effect.sync(() => void files.set(path, new TextDecoder().decode(bytes))),
    makeDirectory: () => Effect.void,
    remove: () => Effect.void,
  })
}

/**
 * The part a path names: "…/solidcraft://l-bracket?t=5&fillet=3" changes the last part's wall
 * thickness and fillet (as a SolidCraft edit would); any other path opens the sample bracket.
 */
export function bracketParamsFor(path: string, current: BracketParams | null): BracketParams {
  const linked = /solidcraft:\/+[^?]*(\?.*)?$/.exec(path)
  if (linked === null) return DEFAULT_BRACKET
  const query = new URLSearchParams(linked[1] ?? "")
  const base = current ?? DEFAULT_BRACKET
  const num = (k: string, d: number) => {
    const v = query.get(k)
    return v !== null && Number.isFinite(Number(v)) ? Number(v) : d
  }
  return { ...base, t: num("t", base.t), r: num("fillet", base.r) }
}

const packed = (params: BracketParams): ImportedGeometry["tessellation"] => {
  const t = buildBracket(params, 2).tessellation
  const faceIds = new Uint32Array(t.triangleFace.length)
  t.triangleFace.forEach((fi, k) => {
    faceIds[k] = faceTag(t.faceIds[fi] ?? ("f0" as FaceId))
  })
  return { positions: t.positions, normals: t.normals, indices: t.indices, faceIds }
}

/** [min, max] of a field's magnitudes. */
const rangeOf = (array: Float32Array | Uint8Array, itemSize: number): readonly [number, number] => {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < array.length / itemSize; i++) {
    let v = array[i * itemSize] ?? 0
    if (itemSize === 3) v = Math.hypot(v, array[i * 3 + 1] ?? 0, array[i * 3 + 2] ?? 0)
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return [lo, hi]
}

/** Publish a canned run's skin and fields as the server lays them out. */
const publish = (
  blobs: BlobStore,
  s: MockSkin,
  summary: Solved["summary"],
  finishedAt: string,
): PublishedResults => {
  const arrays: Record<string, { array: TypedArray; itemSize: number }> = {
    positions: { array: s.positions, itemSize: 3 },
    indices: { array: s.indices, itemSize: 3 },
    faceIds: { array: s.faceTags, itemSize: 1 },
    vonMises: { array: s.vonMises, itemSize: 1 },
    displacement: { array: s.displacement, itemSize: 3 },
    displacementMagnitude: { array: s.displacementMagnitude, itemSize: 1 },
    principal: { array: s.principal, itemSize: 3 },
    ...(s.safetyFactor === null ? {} : { safetyFactor: { array: s.safetyFactor, itemSize: 1 } }),
    trusted: { array: s.trusted, itemSize: 1 },
  }
  const ids: Readonly<Record<string, string>> = blobs.publish("results", arrays)
  const id = (key: string): string => ids[key] ?? ""
  const field = (
    key: string,
    array: Float32Array | Uint8Array,
    itemSize: number,
    unit: string,
  ) => ({
    blob: id(key),
    itemSize,
    range: rangeOf(array, itemSize),
    unit,
  })
  return {
    finishedAt,
    summary,
    skin: {
      positions: id("positions"),
      indices: id("indices"),
      faceIds: id("faceIds"),
      vertices: s.positions.length / 3,
      triangles: s.indices.length / 3,
    },
    fields: {
      vonMises: field("vonMises", s.vonMises, 1, "MPa"),
      displacement: field("displacement", s.displacement, 3, "mm"),
      displacementMagnitude: field("displacementMagnitude", s.displacementMagnitude, 1, "mm"),
      principal: field("principal", s.principal, 3, "MPa"),
      safetyFactor: s.safetyFactor === null ? null : field("safetyFactor", s.safetyFactor, 1, ""),
      trusted: field("trusted", s.trusted, 1, ""),
    },
  }
}

/** Progress through every stage over `durationMs`, in steps of about 90 ms. */
const pace = (durationMs: number, onProgress: (stage: RunStage, withinStage: number) => void) =>
  Effect.forEach(
    RUN_STAGES,
    (stage) => {
      const share = STAGE_SHARE[stage]
      const steps = Math.max(1, Math.round((durationMs * share) / 90))
      return Effect.forEach(
        Array.from({ length: steps + 1 }, (_, k) => k),
        (k) =>
          Effect.sync(() => onProgress(stage, k / steps)).pipe(
            Effect.andThen(
              durationMs > 0 ? Effect.sleep((durationMs * share) / steps) : Effect.void,
            ),
          ),
        { discard: true },
      )
    },
    { discard: true },
  )

export interface DemoOptions {
  /** How long a canned run takes, so its progress can be watched. */
  readonly runDurationMs: number
}

const renderer = Layer.succeed(Renderer, {
  setup: () => Result.fail(notInDemo("results.render")),
})

/**
 * Every session service in the browser. The mesher and solver of one session share the parts it
 * made: a solve finds its bracket by the hash the mesher gave it.
 */
export const demoLayer = ({ runDurationMs }: DemoOptions): Layer.Layer<SessionServices> =>
  Layer.unwrap(
    Effect.sync(() => {
      const parts = new Map<string, BracketParams>()
      let last: BracketParams | null = null
      let runs = 0
      const mesher = Layer.succeed(Mesher, {
        importPart: (path) =>
          Effect.sync(() => {
            const params = bracketParamsFor(path, last)
            last = params
            const { index } = buildBracket(params, 2)
            parts.set(index.source.sha256, params)
            const kind = /solidcraft:/.test(path) ? ("solidcraft" as const) : ("step" as const)
            return {
              index: { ...index, source: { ...index.source, kind, path } },
              tessellation: packed(params),
            }
          }),
        healPart: () =>
          Effect.fail(
            loadpathError(
              "HealFailed",
              "The demo has no healing: its parts are already clean solids.",
              "Import a STEP file in the desktop app to heal it.",
            ),
          ),
      })
      const solver = Layer.effect(
        Solver,
        Effect.gen(function* () {
          const blobs = yield* Blobs
          return {
            solve: ({ ready, onProgress }) => {
              const params = parts.get(ready.geometry.index.source.sha256)
              // Every part a study in this session holds came from this session's mesher.
              if (params === undefined) return Effect.die(new Error("No demo part has this hash."))
              // The session refuses a type with no solver before it asks for a solve.
              const criteria = stressCriteriaOf(ready.study.analysis)
              if (criteria === null)
                return Effect.die(new Error("The demo solves static studies only."))
              return pace(runDurationMs, onProgress).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    runs += 1
                    const { summary, skin } = solveMock(ready, criteria, params, runs)
                    return {
                      summary,
                      publish: (finishedAt: string): Solved => ({
                        summary,
                        snapshot: publish(blobs, skin, summary, finishedAt),
                        probe: () => Result.fail(notInDemo("results.probe")),
                        render: () => Result.fail(notInDemo("results.render")),
                        report: () => Effect.fail(notInDemo("report.export")),
                      }),
                    }
                  }),
                ),
              )
            },
          }
        }),
      )
      return Layer.mergeAll(mesher, solver, renderer).pipe(
        Layer.provideMerge(Blobs.layer),
        Layer.provideMerge(
          Layer.mergeAll(Layer.succeed(FileSystem.FileSystem, memoryFiles()), Path.layer),
        ),
      )
    }),
  )
