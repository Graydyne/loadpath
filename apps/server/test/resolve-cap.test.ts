import type { StaticSummary } from "@loadpath/contracts"
import { mesh } from "@loadpath/mesher-gmsh"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { RESOLVE_NODE_FACTOR } from "../src/pipeline/singularity.ts"
import { example, newSession, ok, tempDir, solve } from "./helpers.ts"

/*
 * The singularity check re-solves on a mesh refined around the hot spots. Refining a hot spot
 * re-meshes the whole face it lies on, so a spot on a long face can multiply the model: this
 * cantilever (fixed at -X, loaded at +X) has hot spots along its 100 mm sides, and refining all
 * three makes the check mesh 3.5x the first one. The re-solve must stay within
 * RESOLVE_NODE_FACTOR x the first mesh, so its solve time stays a bounded multiple of the main
 * solve's; spots that do not fit are reported as unchecked instead of silently dropped.
 */

const SIZE = 2

let summary: StaticSummary
let firstNodes: number

beforeAll(async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "face.-X" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.+X",
    value: "500 N",
    direction: "-Z",
  })
  await ok(session, { cmd: "mesh.set", size: `${SIZE} mm` })
  summary = await solve(session)
  // The pipeline's first pass: the same mesher call, which is deterministic.
  const first = await Effect.runPromise(
    mesh({
      stepPath: example("cantilever"),
      workDir: tempDir(),
      globalSize: SIZE,
      refinements: [],
      order: 2,
    }).pipe(Effect.provide(ToolsLive)),
  )
  firstNodes = first.quality.nodes
})

describe("singularity re-solve size", () => {
  it(`keeps the re-solve within ${RESOLVE_NODE_FACTOR}x the first mesh's nodes`, () => {
    expect(summary.status).not.toBe("refused")
    expect(summary.mesh.nodes).toBeGreaterThan(firstNodes)
    expect(summary.mesh.nodes).toBeLessThanOrEqual(RESOLVE_NODE_FACTOR * firstNodes)
  })

  it("still checks the strongest hot spot: the fixed end's corner is a singularity", () => {
    expect(summary.singularities.length).toBeGreaterThan(0)
    expect(summary.singularities[0]?.why).toMatch(/rigid support/)
  })

  it("says which hot spots were left unchecked and why", () => {
    const check = summary.quality.checks.find((c) => c.id === "singularity")
    expect(check?.status).toBe("warn")
    expect(check?.message).toMatch(/not checked/)
  })
})
