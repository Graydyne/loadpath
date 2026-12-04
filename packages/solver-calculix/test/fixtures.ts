import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  importGeometry,
  mesh as meshStep,
  type FaceId,
  type FaceInfo,
  type GeometryIndexRaw,
  type VolumeMesh,
} from "@loadpath/mesher-gmsh"
import { type ToolServices, ToolsLive } from "@loadpath/tools"
import { Cause, Effect, Exit, Option } from "effect"
import { afterAll } from "vitest"
import { resultBalance, type SolveResult, type SolverError, type Vec3 } from "../src/index.ts"

/** Run an effect with the tools found on this machine. */
export const runLive = <A, E>(effect: Effect.Effect<A, E, ToolServices>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, ToolsLive))

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")

const created: string[] = []
/** A fresh work directory, removed when the test file finishes. */
export const workDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "loadpath-ccx-"))
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

export interface Part {
  readonly index: GeometryIndexRaw
  readonly mesh: VolumeMesh
  readonly workDir: string
  /** The face whose predicate matches exactly one face, narrowed when the predicate narrows. */
  readonly face: {
    <F extends FaceInfo>(match: (f: FaceInfo) => f is F): F
    (match: (f: FaceInfo) => boolean): FaceInfo
  }
}

export type CylinderFace = Extract<FaceInfo, { readonly kind: "cylinder" }>

/** Matches the cylinders of one radius, typed as cylinders (so `.axis` needs no fallback). */
export const cylinderOf =
  (radius: number) =>
  (f: FaceInfo): f is CylinderFace =>
    f.kind === "cylinder" && f.radius === radius

/** Import and mesh an example part. `refine` picks faces to refine, given the index. */
export const meshPart = async (
  name: string,
  globalSize: number,
  refine: (index: GeometryIndexRaw) => { faces: FaceId[]; size: number }[] = () => [],
): Promise<Part> => {
  const dir = workDir()
  const stepPath = join(EXAMPLES, `${name}.step`)
  const { index } = await runLive(importGeometry(stepPath, dir))
  const { mesh } = await runLive(
    meshStep({
      stepPath,
      workDir: dir,
      globalSize,
      refinements: refine(index).map((r) => ({ by: "faces" as const, ...r })),
      order: 2,
    }),
  )
  const face = (match: (f: FaceInfo) => boolean): FaceInfo => {
    const found = index.faces.filter(match)
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one matching face in ${name}, found ${found.length}`)
    }
    return found[0]
  }
  return { index, mesh, workDir: dir, face: face as Part["face"] }
}

export const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) < tol
export const planeWithNormal = (n: Vec3) => (f: FaceInfo) =>
  f.kind === "plane" && f.normal.every((c, i) => near(c, n[i] ?? NaN))

export const nodesOf = (part: Part, face: FaceInfo): number[] => [
  ...(part.mesh.faceNodeSets[face.id] ?? []),
]
export const elementFacesOf = (part: Part, face: FaceInfo) => [
  ...(part.mesh.faceElementFaces[face.id] ?? []),
]

export const coord = (mesh: VolumeMesh, i: number): Vec3 => [
  mesh.nodes[3 * i] ?? NaN,
  mesh.nodes[3 * i + 1] ?? NaN,
  mesh.nodes[3 * i + 2] ?? NaN,
]

export const failureOf = async <A>(
  effect: Effect.Effect<A, SolverError, ToolServices>,
): Promise<SolverError> => {
  const exit = await Effect.runPromiseExit(Effect.provide(effect, ToolsLive))
  if (Exit.isSuccess(exit)) throw new Error("expected the solve to fail")
  const error = Cause.findErrorOption(exit.cause)
  if (Option.isNone(error)) throw new Error(String(exit.cause))
  return error.value
}

/** The larger of the force and moment residuals, normalised as the product's equilibrium check. */
export const equilibriumError = (part: Part, result: SolveResult): number => {
  const { force, moment } = resultBalance(part.mesh.nodes, result)
  return Math.max(force, moment)
}

export const relativeError = (computed: number, reference: number) =>
  Math.abs(computed - reference) / Math.abs(reference)
