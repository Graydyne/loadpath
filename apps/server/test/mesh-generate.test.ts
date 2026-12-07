import { copyFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import type { MeshGenerated, RenderResult, StaticSummary } from "@loadpath/contracts"
import { loadGeometry } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import { bracket } from "../../../packages/study/test/fixtures.ts"
import { meshingError } from "../src/pipeline/mesh-preview.ts"
import { FACE_ID, example, fail, newSession, ok, tempDir } from "./helpers.ts"

/*
 * mesh.generate: the setup meshed without solving, its quality said and drawn, and the mesh kept
 * so the next run of the same setup starts from it.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })

/** The axial bar (uniform stress, no hot spots: one mesh per run), from a copy of its file. */
const bar = async () => {
  const step = join(tempDir("loadpath-mesh-generate-"), "bar.step")
  copyFileSync(example("cantilever"), step)
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: step })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      {
        cmd: "material.assign",
        custom: { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" },
      },
      ...["-X", "-Y", "-Z"].map((n) => ({ cmd: "support.add", kind: "sliding", target: plane(n) })),
      { cmd: "load.add", kind: "force", target: plane("+X"), value: "10 kN", direction: "+X" },
      { cmd: "mesh.set", size: "5 mm" },
    ],
  })
  return { session, step }
}

const generate = async (session: Awaited<ReturnType<typeof bar>>["session"]) =>
  (await ok(session, { cmd: "mesh.generate" })).value as MeshGenerated

describe("mesh.generate", () => {
  it("meshes without solving, says the quality in words, and answers again without meshing", async () => {
    const { session } = await bar()
    const first = await generate(session)
    expect(first.outcome).toBe("meshed")
    expect(first.mesh.size).toBe(5)
    expect(first.mesh.elements).toBeGreaterThan(0)
    expect(first.mesh.quality.min).toBeGreaterThan(0)
    expect(first.mesh.quality.min).toBeLessThanOrEqual(first.mesh.quality.mean)
    expect(first.mesh.sentence).toMatch(/elements of 5 mm/)
    expect(first.mesh.sentence).not.toMatch(FACE_ID)
    expect(session.snapshot().results).toBeNull()

    const again = await generate(session)
    expect(again).toEqual({ ...first, outcome: "alreadyMeshed" })
  }, 120_000)

  it("shows the mesh in the snapshot, stale once the setup meshes differently", async () => {
    const { session } = await bar()
    const made = await generate(session)
    const generated = session.snapshot().mesh.generated
    expect(generated).toMatchObject({ summary: made.mesh, stale: false })
    expect(generated?.quality.range[1]).toBe(1)
    // A load meshes the same: the mesh is still this setup's.
    await ok(session, { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" })
    expect(session.snapshot().mesh.generated?.stale).toBe(false)
    await ok(session, { cmd: "mesh.set", size: "4 mm" })
    expect(session.snapshot().mesh.generated?.stale).toBe(true)
  }, 120_000)

  it("draws the mesh coloured by quality before any run", async () => {
    const { session } = await bar()
    const before = await fail(session, { cmd: "results.render", field: "meshQuality" })
    expect(before.fix).toContain("mesh.generate")
    await generate(session)
    const picture = (await ok(session, { cmd: "results.render", field: "meshQuality" }))
      .value as RenderResult
    expect(picture.mimeType).toBe("image/png")
    expect(picture.annotations.legend?.heading).toContain("Element quality")
    expect(picture.annotations.notes.join(" ")).toContain("Poor below 0.2")
  }, 120_000)

  it("keeps the mesh for the run: a run of the same setup does not mesh the part again", async () => {
    const { session, step } = await bar()
    const made = await generate(session)
    // Without the part's file the mesher cannot run: the run can only use the kept mesh.
    rmSync(step)
    await ok(session, { cmd: "study.run" })
    const summary = (await ok(session, { cmd: "results.summary" })).value as StaticSummary
    expect(summary.mesh.elements).toBe(made.mesh.elements)
  }, 180_000)
})

describe("a meshing failure", () => {
  it("carries the faces it happened on, said in place words", () => {
    const geometry = loadGeometry(bracket())
    const face = geometry.index.faces[0]?.id
    if (face === undefined) throw new Error("fixture has no faces")
    const error = meshingError(
      {
        _tag: "MesherError",
        code: "MeshingFailed",
        message: `Gmsh could not mesh the part's surfaces: surface ${face.slice(1)} failed`,
        fix: "Try a smaller mesh size.",
        details: "the log",
        faces: [face],
      },
      geometry,
    )
    expect(error.message).not.toMatch(FACE_ID)
    expect(error.details).toMatchObject({ faces: [face], likely: false, log: "the log" })
  })
})
