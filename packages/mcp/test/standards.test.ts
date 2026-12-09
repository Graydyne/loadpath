import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect } from "./harness.ts"

/*
 * Company standards reach an agent through study_snapshot, with no tool of their own: the minimum
 * safety factor, the company materials (their values, ready for material.assign custom), and
 * which file they came from.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
  writeFileSync(
    join(h.workDir, "loadpath.standards.json"),
    JSON.stringify({
      name: "Acme standards",
      version: "3",
      minimumSafetyFactor: { default: 2.5 },
      materials: {
        company: [
          {
            id: "acme-6061-plate",
            name: "6061-T6 plate (ACME-M-12)",
            E: "68.9 GPa",
            nu: 0.33,
            density: "2.70 g/cm^3",
            yield: "240 MPa",
            source: "ACME-M-12 rev C, table 2",
          },
        ],
      },
    }),
  )
  await h.call("geometry_import", { sample: "l-bracket" })
})
afterAll(() => h.close())

describe("company standards in study_snapshot", () => {
  it("names the standards, their minimum safety factor and the company materials", async () => {
    const reply = await h.call("study_snapshot", {})
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("Company standards: Acme standards v3")
    expect(reply.text).toContain("minimum safety factor 2.5 static")
    expect(reply.text).toContain("6061-T6 plate (ACME-M-12): E 68.9 GPa")
  })

  it("carries the rules whole in the JSON snapshot", async () => {
    const reply = await h.call("study_snapshot", { format: "json" })
    const snap = JSON.parse(reply.text)
    expect(snap.standards.inForce.state).toBe("applied")
    expect(snap.standards.inForce.rules.minimumSafetyFactor.default).toBe(2.5)
    expect(snap.standards.inForce.rules.materials.company[0].yield).toBe("240 MPa")
  })

  it("lets an agent assign a company material as a custom material", async () => {
    const reply = await h.call("study_apply", {
      commands: [
        {
          cmd: "material.assign",
          custom: {
            name: "6061-T6 plate (ACME-M-12)",
            E: "68.9 GPa",
            nu: 0.33,
            density: "2.70 g/cm^3",
            yield: "240 MPa",
            source: "ACME-M-12 rev C, table 2",
          },
        },
      ],
    })
    expect(reply.isError).toBe(false)
    expect(h.session.snapshot().material?.name).toBe("6061-T6 plate (ACME-M-12)")
  })
})
