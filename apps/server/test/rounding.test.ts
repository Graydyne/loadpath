import type { FaceId } from "@loadpath/contracts"
import { type VolumeMesh, mesh } from "@loadpath/mesher-gmsh"
import { type LoadedGeometry, loadGeometry } from "@loadpath/study"
import { ToolsLive } from "@loadpath/tools"
import { Effect, Result } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { importStep } from "../src/geometry.ts"
import { exclusionDistances } from "../src/pipeline/exclusion.ts"
import { spanOver, surfaceNodes } from "../src/pipeline/extremes.ts"
import {
  type FeatureAnchor,
  featureAnchors,
  nodeDensity,
  planCheck,
  spotsToCheck,
} from "../src/pipeline/singularity.ts"
import { example, tempDir } from "./helpers.ts"

/*
 * CalculiX adds a model up in a different order on every run with more than one thread, so the same
 * study's stresses differ in about their twelfth digit from run to run. A bar pulled from a fixed
 * root reads 99.999 MPa nearly everywhere, and which of those equal places came out highest decided
 * what the check refined: one Mac gave safety factors of 2.4952 and 2.4454 for one study.
 */

const SIZE = 5
const PULL = 99.999
/** The root's edge stands this much above the rest of the bar on this mesh. */
const ROOT = 1.0223

/** Deterministic pseudo-random numbers (mulberry32). */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

let bar: VolumeMesh
let geometry: LoadedGeometry
let anchors: readonly FeatureAnchor[]
let root: FaceId

beforeAll(async () => {
  const stepPath = example("cantilever")
  const { index } = Result.getOrThrow(await importStep(stepPath, tempDir(), ToolsLive))
  const meshed = await Effect.runPromise(
    mesh({ stepPath, workDir: tempDir(), globalSize: SIZE, refinements: [], order: 2 }).pipe(
      Effect.provide(ToolsLive),
    ),
  )
  bar = meshed.mesh
  geometry = loadGeometry(index)
  const end = (x: number) => {
    const face = index.faces.find((f) => Math.abs(f.centroid[0] - x) < 1e-6)
    if (face === undefined) throw new Error(`no face at x = ${x}`)
    return face.id
  }
  root = end(0)
  anchors = featureAnchors(bar, geometry, {
    supported: new Map([[root, "fixed"]]),
    loaded: new Set([end(100)]),
    tied: new Set(),
    contact: new Set(),
    patches: [],
    connectors: [],
  })
})

/** The pulled bar's stress as one run computes it: the same numbers, rounded another way. */
const solvedOnce = (run: number): Float64Array => {
  const next = random(run)
  const held = new Set(anchors.find((a) => a.cause.kind === "supportBoundary")?.nodes)
  return Float64Array.from({ length: bar.nodes.length / 3 }, (_, n) => {
    return PULL * (held.has(n) ? ROOT : 1) * (1 + 1e-12 * (next() - 0.5))
  })
}

const check = (field: Float64Array) =>
  planCheck(
    { globalSize: SIZE, refinements: [], patches: [] },
    spotsToCheck(bar, field, SIZE, anchors, geometry, exclusionDistances(geometry)),
    { nodes: bar.nodes.length / 3, density: nodeDensity(bar) },
    geometry,
  )

const RUNS = Array.from({ length: 40 }, (_, i) => i + 1)

describe("a study solved again and again", () => {
  it("has the same places checked every time", () => {
    const choices = RUNS.map((run) => {
      const { checked, unchecked, plan } = check(solvedOnce(run))
      const places = (spots: typeof checked) => spots.map((s) => ({ at: s.at, cause: s.cause }))
      return { checked: places(checked), unchecked: places(unchecked), plan }
    })
    for (const choice of choices) expect(choice).toEqual(choices[0])
  })

  it("never takes rounding for a hot spot: only the fixed root stands out", () => {
    for (const run of RUNS) {
      const { checked, unchecked } = check(solvedOnce(run))
      const hot = [...checked, ...unchecked].filter((s) => s.ball === undefined)
      expect(hot.map((s) => s.cause)).toEqual([
        { kind: "supportBoundary", face: root, support: "fixed" },
      ])
    }
  })

  it("has its highest and lowest stress read at the same place every time", () => {
    const places = RUNS.map((run) => {
      const span = spanOver(bar, solvedOnce(run), surfaceNodes(bar))
      return { min: span?.min.at, max: span?.max.at }
    })
    for (const place of places) expect(place).toEqual(places[0])
  })
})
