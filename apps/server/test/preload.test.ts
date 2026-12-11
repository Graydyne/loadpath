import { describe, expect, it } from "vitest"
import { FACE_ID, answer, example, newSession, ok, solve, textsOf } from "./helpers.ts"

/*
 * A preloaded bolt through a real run (assemblies spec 09): two 16 x 16 x 10 mm steel plates in
 * frictionless contact, one M10 8.8 bolt tightened to 20 kN, then pulled apart by a service load
 * on the plates' outer faces. Statics of the upper plate: bolt tension = clamp force + pull. The
 * plates have no yield strength, so the verdict is about the joint and the bolt alone.
 */

const STEEL = { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" }

const joint = (
  pull: string | null,
  { preload = "20 kN", kind = "contact" }: { preload?: string | null; kind?: string } = {},
) => [
  { cmd: "geometry.import", path: example("preloaded-joint") },
  { cmd: "material.assign", custom: STEEL },
  { cmd: "mesh.set", size: "2.5 mm" },
  { cmd: "contact.set", kind, between: ["body1", "body2"] },
  {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "plane", normal: "-X", near: [-8, 0, 5], count: 1 } },
  },
  {
    cmd: "connector.add",
    kind: "bolt",
    through: "hole1",
    size: "M10",
    ...(preload === null ? {} : { preload }),
  },
  ...(pull === null
    ? []
    : [
        {
          cmd: "load.add",
          kind: "force",
          target: { query: { kind: "plane", normal: "+Z", near: [0, 0, 20], count: 1 } },
          value: pull,
          direction: "+Z",
        },
        {
          cmd: "load.add",
          kind: "force",
          target: { query: { kind: "plane", normal: "-Z", near: [0, 0, 0], count: 1 } },
          value: pull,
          direction: "-Z",
        },
      ]),
]

const run = async (commands: readonly unknown[]) => {
  const session = newSession()
  for (const c of commands) await ok(session, c)
  return solve(session)
}

describe("a joint preloaded by one M10 bolt", () => {
  it("reaches its preload, keeps it locked, and shares a pull by the statics of the plate", async () => {
    const summary = await run(joint("5 kN"))
    const check = summary.quality.checks.find((c) => c.id === "preload")
    expect(check?.status, check?.message).toBe("pass")
    const [bolt] = summary.connectors ?? []
    const [j] = summary.joints ?? []
    expect(bolt?.bolt?.preload?.target).toBe(20_000)
    expect(Math.abs((bolt?.bolt?.preload?.reached ?? 0) - 20_000)).toBeLessThan(20)
    expect(Math.abs((j?.clamp?.tightened ?? 0) - 20_000)).toBeLessThan(100)
    // F_bolt − F_contact = F_ext, and the bolt takes a share C of the pull while it stays closed.
    expect(Math.abs((bolt?.axial ?? 0) - (j?.clamp?.loaded ?? 0) - 5000)).toBeLessThan(25)
    expect(j?.state).toBe("closed")
    expect(j?.jointConstant ?? 0).toBeGreaterThan(0.2)
    expect(j?.jointConstant ?? 1).toBeLessThan(0.4)
    expect(summary.verdict.notes.join(" ")).toMatch(
      /applied as a force in a first step and then locked/,
    )
    for (const text of textsOf(summary)) expect(text).not.toMatch(FACE_ID)
  }, 600_000)

  it("separates past its separation load, failing a no-separation requirement but staying trusted", async () => {
    const summary = await run([...joint("31 kN"), { cmd: "study.set", noSeparation: true }])
    expect(summary.status).not.toBe("refused")
    expect(summary.joints?.[0]?.state).toBe("separated")
    expect(summary.verdict.outcome).toBe("fails")
    expect(summary.verdict.headline).toMatch(
      /joint between the lower plate and the upper plate separates/,
    )
    expect(summary.verdict.notes.join(" ")).toMatch(/clamp force near it falls from 20 kN to 0 kN/)
  }, 600_000)

  it("never says bonded plates stay clamped: separation is not judged, the textbook load is given", async () => {
    const summary = await run([
      ...joint("31 kN", { kind: "bonded" }),
      { cmd: "study.set", noSeparation: true },
    ])
    expect(summary.joints?.[0]).toMatchObject({ kind: "bonded", clamp: null, state: null })
    expect(summary.verdict.outcome).toBe("unchecked")
    expect(summary.verdict.headline).toMatch(/joint separation, which is not judged/)
    expect(summary.verdict.notes.join(" ")).toMatch(/separates at an external tension of about/)
  }, 600_000)

  it("warns before the run that a bolt across contact without a preload carries nothing", async () => {
    const session = newSession()
    for (const c of joint("5 kN", { preload: null })) await ok(session, c)
    const { problems } = await answer(session, { cmd: "study.check" })
    const warning = problems.find((p) => p.code === "PreloadNotGiven")
    expect(warning?.message).toMatch(/has no preload: it carries nothing until they part/)
  })
})
