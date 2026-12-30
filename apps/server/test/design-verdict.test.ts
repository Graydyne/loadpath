import type { Candidate } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { example, newSession, ok } from "./helpers.ts"

/*
 * The design loop follows the run's verdict: a version whose verdict fails is never best, on
 * whichever criterion it fails, and the reason is the verdict's. Changing a target judges the same
 * run again, both ways, without solving.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })
const sliding = ["-X", "-Y", "-Z"].map((normal) => ({
  cmd: "support.add",
  kind: "sliding",
  target: plane(normal),
}))
const pull = (value: string) => ({
  cmd: "load.add",
  kind: "force",
  target: plane("+X"),
  value,
  direction: "+X",
})
const steel = {
  name: "Test steel",
  E: "207 GPa",
  nu: 0.29,
  density: "7.85 g/cm^3",
  yield: "250 MPa",
}

/** The one version solved with a goal of the least mass. */
const solved = async (part: string, commands: readonly unknown[]): Promise<Session> => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example(part) })
  for (const c of commands) await ok(session, c)
  await ok(session, { cmd: "study.goal", goal: { minimise: "mass" } })
  await ok(session, { cmd: "study.run" })
  return session
}

const only = (session: Session): Candidate & { readonly best: boolean } => {
  const design = session.snapshot().design
  const [candidate] = design?.candidates ?? []
  if (candidate === undefined) throw new Error("no candidate")
  return { ...candidate, best: design?.best === candidate.n }
}

describe("a version whose verdict fails", () => {
  it("is not best when it strains past the plastic limit, and is best within it", async () => {
    const plastic = {
      points: [
        { stress: "250 MPa", strain: 0 },
        { stress: "300 MPa", strain: 0.1 },
      ],
      source: "A bilinear curve stated by this test",
    }
    const session = await solved("cantilever", [
      { cmd: "material.assign", custom: { ...steel, plastic } },
      ...sliding,
      pull("27 kN"),
      { cmd: "mesh.set", size: "5 mm" },
      { cmd: "study.set", analysis: { type: "static", plasticity: true }, maxPlasticStrain: 0.02 },
    ])
    expect(session.snapshot().results?.summary.verdict.outcome).toBe("fails")
    expect(only(session)).toMatchObject({ best: false, brief: "over the plastic strain limit" })
    expect(only(session).reason).toMatch(/^fails: 4% plastic strain at .* the study's 2% limit$/)
    // It yields, and is judged by its plastic strain, not by a safety factor of 1.
    await ok(session, { cmd: "study.set", maxPlasticStrain: 0.05 })
    expect(only(session)).toMatchObject({ best: true, reason: null })
    await ok(session, { cmd: "study.set", maxPlasticStrain: 0.03 })
    expect(only(session)).toMatchObject({ best: false, brief: "over the plastic strain limit" })
    expect(only(session).reason).toBe("has 4% plastic strain, above the 3% limit")
  }, 240_000)

  it("is not best over its temperature limit, until the limit is raised", async () => {
    const session = await solved("cantilever", [
      { cmd: "material.assign", custom: { ...steel, conductivity: "50 W/(m*K)" } },
      { cmd: "mesh.set", size: "5 mm" },
      { cmd: "study.set", analysis: { type: "thermal" }, maxTemperature: "85 °C" },
      { cmd: "thermal.add", kind: "temperature", target: plane("-X"), value: "100 °C" },
      { cmd: "thermal.add", kind: "temperature", target: plane("+X"), value: "20 °C" },
    ])
    expect(only(session)).toMatchObject({
      best: false,
      brief: "over the temperature limit",
      reason: "fails: the hottest point is 100 °C, 15 K over the 85 °C limit",
    })
    await ok(session, { cmd: "study.set", maxTemperature: "120 °C" })
    expect(only(session).best).toBe(true)
    await ok(session, { cmd: "study.set", maxTemperature: "90 °C" })
    expect(only(session)).toMatchObject({
      best: false,
      reason: "reaches 100 °C, over the 90 °C limit",
    })
  }, 240_000)

  it("is not best short of its fatigue life, until fewer cycles are asked for", async () => {
    const fatigue = {
      kind: "endurance",
      limit: "310 MPa",
      f: 0.86,
      source: "Shigley's 10th ed., Example 6-2",
    }
    // 331 MPa fully reversed: about 400,000 cycles.
    const session = await solved("cantilever", [
      {
        cmd: "material.assign",
        custom: { ...steel, yield: "345 MPa", ultimate: "621 MPa", fatigue },
      },
      ...sliding,
      pull("33.1 kN"),
      { cmd: "mesh.set", size: "5 mm" },
      {
        cmd: "study.set",
        analysis: { type: "fatigue", surface: "polished", reliability: 0.5, loading: "bending" },
        minLife: "1e6",
      },
    ])
    expect(session.snapshot().results?.summary.verdict.outcome).toBe("fails")
    expect(only(session)).toMatchObject({ best: false, brief: "too short a life" })
    expect(only(session).reason).toMatch(/^fails: lasts about .* cycles/)
    await ok(session, { cmd: "study.set", minLife: "1e5" })
    expect(only(session).best).toBe(true)
    // At a life it was not solved for, only a run says whether a factor above 1 is kept.
    await ok(session, { cmd: "study.set", targetSafetyFactor: 1.2 })
    expect(only(session)).toMatchObject({ best: false, brief: "needs a re-run" })
  }, 240_000)
})
