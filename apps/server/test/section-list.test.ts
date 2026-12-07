import type { RenderResult, ResultsListed, StudySnapshot } from "@loadpath/contracts"
import { blendField, blendFlags, clipPlane, sectionCap } from "@loadpath/viewport"
import { beforeAll, describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { example, fail, newSession, ok, solve } from "./helpers.ts"

/*
 * Section views and listed values on the Lamé cylinder (the benchmark lame-cylinder): a quarter
 * of an open-ended thick cylinder, bore 50 mm, outside 100 mm, 100 MPa in the bore. Through the
 * wall the hoop stress is p ri² / (ro² − ri²) · (1 + ro² / r²) and the radial stress
 * p ri² / (ro² − ri²) · (1 − ro² / r²), the axial stress zero (Timoshenko & Goodier §28).
 */

const A = (100 * 50 ** 2) / (100 ** 2 - 50 ** 2)
const hoop = (r: number) => A * (1 + 100 ** 2 / r ** 2)
const radial = (r: number) => A * (1 - 100 ** 2 / r ** 2)
const lameVonMises = (r: number) => {
  const [t, s] = [hoop(r), radial(r)]
  return Math.sqrt(t * t + s * s - t * s)
}
/** The PRD's stress tolerance (benchmarks TOLERANCE.stress). */
const STRESS_TOLERANCE = 0.05

let session: Session
let snapshot: StudySnapshot

const plane = (normal: string) => ({ query: { kind: "plane", normal } })

beforeAll(async () => {
  session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("thick-cylinder") })
  await ok(session, {
    cmd: "material.assign",
    custom: { name: "Structural steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" },
  })
  for (const normal of ["-X", "-Y", "-Z"])
    await ok(session, { cmd: "support.add", kind: "sliding", target: plane(normal) })
  await ok(session, {
    cmd: "load.add",
    kind: "pressure",
    target: { query: { kind: "cylinder", radius: "50 mm" } },
    value: "100 MPa",
  })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  await solve(session)
  snapshot = session.snapshot()
}, 120_000)

const at45 = (r: number) => [r * Math.SQRT1_2, r * Math.SQRT1_2, 10] as const

describe("results.list along a path through the wall", () => {
  it("matches Lamé's hoop stress within the stress tolerance at every point", async () => {
    const listed = (
      await ok(session, {
        cmd: "results.list",
        path: { from: at45(50), to: at45(100), points: 11 },
        fields: ["principalMax", "vonMises"],
      })
    ).value as ResultsListed
    if (listed.format !== "json") throw new Error("json by default")
    expect(listed.columns.map((c) => [c.key, c.unit])).toEqual([
      ["distance", "mm"],
      ["x", "mm"],
      ["y", "mm"],
      ["z", "mm"],
      ["principalMax", "MPa"],
      ["vonMises", "MPa"],
      ["trusted", ""],
    ])
    expect(listed.count).toBe(11)
    expect(listed.notes).toEqual([])
    for (const row of listed.rows) {
      const [distance, , , , s1, vm, trusted] = row
      const r = 50 + Number(distance)
      expect(trusted).toBe(true)
      expect(Math.abs(Number(s1) / hoop(r) - 1), `σ1 at r = ${r}`).toBeLessThan(STRESS_TOLERANCE)
      expect(Math.abs(Number(vm) / lameVonMises(r) - 1), `σvm at r = ${r}`).toBeLessThan(
        STRESS_TOLERANCE,
      )
    }
  })

  it("writes the same table as CSV, units in the header", async () => {
    const listed = (
      await ok(session, {
        cmd: "results.list",
        path: { from: at45(50), to: at45(100), points: 3 },
        fields: ["principalMax"],
        format: "csv",
      })
    ).value as ResultsListed
    if (listed.format !== "csv") throw new Error("csv asked")
    const lines = listed.csv.split("\n")
    expect(lines[0]).toBe("distance (mm),x (mm),y (mm),z (mm),principal max (MPa),trusted")
    expect(lines).toHaveLength(4)
    expect(lines[1]).toMatch(/^0,35\.3553,35\.3553,10,\d+(\.\d+)?,yes$/)
    expect(lines[3]?.startsWith("50,")).toBe(true)
  })

  it("leaves points outside the part empty and says so", async () => {
    const listed = (
      await ok(session, {
        cmd: "results.list",
        path: { from: [0, 0, 10], to: at45(75), points: 4 },
      })
    ).value as ResultsListed
    if (listed.format !== "json") throw new Error("json by default")
    expect(listed.rows[0]?.slice(4)).toEqual([null, null, null])
    expect(listed.notes).toEqual(["2 of 4 points lie outside the part: their cells are empty."])
  })

  it("lists every node of a face", async () => {
    const listed = (
      await ok(session, {
        cmd: "results.list",
        target: { query: { kind: "cylinder", radius: "100 mm" } },
        fields: ["vonMises"],
      })
    ).value as ResultsListed
    if (listed.format !== "json") throw new Error("json by default")
    expect(listed.over).toBe("target")
    expect(listed.count).toBeGreaterThan(20)
    for (const [x, y, , vm] of listed.rows) {
      expect(Math.hypot(Number(x), Number(y))).toBeCloseTo(100, 0)
      expect(Math.abs(Number(vm) / lameVonMises(100) - 1)).toBeLessThan(STRESS_TOLERANCE)
    }
  })

  it("refuses a safety factor for a material without a yield strength, and a path with a target", async () => {
    expect(
      (await fail(session, { cmd: "results.list", target: "face.top", fields: ["safetyFactor"] }))
        .code,
    ).toBe("NoSafetyFactor")
    expect(
      (
        await fail(session, {
          cmd: "results.list",
          target: "face.top",
          path: { from: [0, 0, 0], to: [1, 1, 1] },
        })
      ).code,
    ).toBe("InvalidCommand")
  })
})

/** A blob as the app receives it. */
const blob = <T>(id: string, as: (buffer: ArrayBuffer) => T): T => {
  const b = session.blob(id)
  if (b === undefined) throw new Error(`no blob ${id}`)
  return as(b.data.slice().buffer)
}

describe("a section of the wall", () => {
  it("fills the cut face from the volume field: Lamé's gradient through the wall, as the app gets it", () => {
    const volume = snapshot.results?.volume
    const skin = snapshot.results?.skin
    if (!volume || !skin) throw new Error("a solved run publishes its volume and skin")
    const positions = blob(volume.positions, (b) => new Float32Array(b))
    const elements = blob(volume.elements, (b) => new Uint32Array(b))
    const vonMises = blob(volume.vonMises, (b) => new Float32Array(b))
    const trusted = blob(volume.trusted, (b) => new Uint8Array(b))
    expect(positions.length).toBe(volume.nodes * 3)
    expect(elements.length).toBe(volume.elementCount * 10)
    const skinPositions = blob(skin.positions, (b) => new Float32Array(b))
    const cut = clipPlane({ normal: "+Z", at: 10 }, skinPositions)
    const cap = sectionCap({ positions, elements }, cut)
    const values = blendField(cap.blend, vonMises)
    const flags = blendFlags(cap.blend, trusted)
    expect(values.length).toBeGreaterThan(100)
    // Area of a quarter annulus: the cut face covers the whole wall.
    let worst = 0
    for (let i = 0; i < values.length; i++) {
      const r = Math.hypot(cap.positions[i * 3] ?? 0, cap.positions[i * 3 + 1] ?? 0)
      expect(cap.positions[i * 3 + 2]).toBeCloseTo(10, 4)
      if (flags[i] !== 1) continue
      worst = Math.max(
        worst,
        Math.abs((values[i] ?? 0) / lameVonMises(Math.min(100, Math.max(50, r))) - 1),
      )
    }
    expect(worst).toBeLessThan(STRESS_TOLERANCE)
  })

  it("colours the cut face on every stress plot: element stress and the error indicator too", async () => {
    const volume = snapshot.results?.volume
    const skin = snapshot.results?.skin
    if (!volume || !skin) throw new Error("a solved run publishes its volume and skin")
    const cut = clipPlane(
      { normal: "+Z", at: 10 },
      blob(skin.positions, (b) => new Float32Array(b)),
    )
    const cap = sectionCap(
      {
        positions: blob(volume.positions, (b) => new Float32Array(b)),
        elements: blob(volume.elements, (b) => new Uint32Array(b)),
      },
      cut,
    )
    for (const id of [volume.vonMisesElement, volume.error]) {
      const field = blob(id, (b) => new Float32Array(b))
      expect(field.length).toBe(volume.nodes)
      const values = blendField(cap.blend, field)
      expect(values.every(Number.isFinite)).toBe(true)
      expect(Math.max(...values)).toBeGreaterThan(0)
    }
    // Element stress through the wall still follows Lamé (each element's own value, no averaging).
    const element = blendField(
      cap.blend,
      blob(volume.vonMisesElement, (b) => new Float32Array(b)),
    )
    const i = element.indexOf(Math.max(...element))
    const r = Math.hypot(cap.positions[i * 3] ?? 0, cap.positions[i * 3 + 1] ?? 0)
    expect(r).toBeLessThan(60)
    for (const command of [{ field: "error" }, { field: "vonMises", stress: "element" }]) {
      const image = (
        await ok(session, {
          cmd: "results.render",
          view: "+Z",
          clip: { normal: "+Z", at: 10 },
          ...command,
        })
      ).value as RenderResult
      expect(image.annotations.title).toContain("Section at z = 10 mm")
    }
  })

  it("renders it headless, saying where the section is", async () => {
    const image = (
      await ok(session, {
        cmd: "results.render",
        field: "vonMises",
        view: "+Z",
        clip: { normal: "+Z", at: 10 },
      })
    ).value as RenderResult
    expect(image.annotations.title).toContain("Section at z = 10 mm")
    const whole = (await ok(session, { cmd: "results.render", field: "vonMises", view: "+Z" }))
      .value as RenderResult
    // Same scale: the section reads the plot's own legend.
    expect(image.annotations.legend).toEqual(whole.annotations.legend)
    expect(image.base64).not.toBe(whole.base64)
  })

  it("refuses a section of the setup, which has no volume field", async () => {
    expect(
      (await fail(session, { cmd: "results.render", field: "setup", clip: { normal: "+Z" } })).code,
    ).toBe("InvalidCommand")
  })
})

describe("a section through any plane", () => {
  it("cuts on a slant through a point: the radial plane at 45° still shows Lamé through the wall", async () => {
    // The plane x = y through the axis, removing the side x > y.
    const listed = (
      await ok(session, {
        cmd: "results.list",
        section: { normal: [1, -1, 0], through: [0, 0, 10] },
        fields: ["vonMises"],
      })
    ).value as ResultsListed
    if (listed.format !== "json") throw new Error("json by default")
    expect(listed.over).toBe("section")
    expect(listed.count).toBeGreaterThan(50)
    expect(listed.notes[0]).toBe(
      "Section through (0, 0, 10) mm: one row per point where the plane crosses an element edge.",
    )
    let worst = 0
    for (const [x, y, , vm, trusted] of listed.rows) {
      expect(Number(x)).toBeCloseTo(Number(y), 3)
      if (trusted !== true) continue
      const r = Math.min(100, Math.max(50, Math.hypot(Number(x), Number(y))))
      worst = Math.max(worst, Math.abs(Number(vm) / lameVonMises(r) - 1))
    }
    expect(worst).toBeLessThan(STRESS_TOLERANCE)
  })

  it("cuts through the weakest spot, the bore, and names it in words", async () => {
    const weakest = snapshot.results?.summary
    const at = weakest?.analysis === "static" ? weakest.peaks.governing?.at : undefined
    if (at === undefined) throw new Error("the cylinder has a weakest spot")
    const listed = (
      await ok(session, {
        cmd: "results.list",
        section: { through: "weakest", normal: "+Z" },
        format: "csv",
      })
    ).value as ResultsListed
    expect(listed.notes[0]).toMatch(/^Section through the weakest spot, across z: /)
    if (listed.format !== "csv") throw new Error("csv asked")
    for (const line of listed.csv.split("\n").slice(1, 20))
      expect(Number(line.split(",")[2])).toBeCloseTo(at[2], 3)
    const image = (
      await ok(session, {
        cmd: "results.render",
        field: "vonMises",
        view: "+Z",
        clip: { through: "weakest", normal: "+Z" },
      })
    ).value as RenderResult
    expect(image.annotations.title).toContain("Section through the weakest spot, across z")
  })

  it("probes on the cut face what the list reads there", async () => {
    const listed = (
      await ok(session, {
        cmd: "results.list",
        section: { normal: "+Z", at: 10 },
        fields: ["vonMises"],
      })
    ).value as ResultsListed
    if (listed.format !== "json") throw new Error("json by default")
    const row = listed.rows.find(
      (r) => r[4] === true && Math.hypot(Number(r[0]), Number(r[1])) > 70,
    )
    if (row === undefined) throw new Error("a trusted point inside the wall")
    const probe = (
      await ok(session, {
        cmd: "results.probe",
        at: [Number(row[0]), Number(row[1]), Number(row[2])],
      })
    ).value as { vonMises: number; method: string }
    expect(probe.method).toBe("interpolated")
    expect(Math.abs(probe.vonMises / Number(row[3]) - 1)).toBeLessThan(0.02)
  })

  it("takes a flat face's own plane, and refuses a curved face without a normal", async () => {
    const shown = (await ok(session, { cmd: "view.set", clip: { through: plane("-Z") } }))
      .value as { settings: { clip: { normal: unknown; through: number[]; label: string } } }
    expect(shown.settings.clip.normal).toEqual([0, 0, -1])
    expect(shown.settings.clip.through[2]).toBeCloseTo(0, 6)
    expect(shown.settings.clip.label).toBeTypeOf("string")
    const curved = await fail(session, {
      cmd: "view.set",
      clip: { through: { query: { kind: "cylinder", radius: "50 mm" } } },
    })
    expect(curved.code).toBe("InvalidCommand")
    expect(curved.message).toContain("is not one flat face")
  })

  it("refuses a plane that misses the part, and a section with neither normal nor face", async () => {
    expect(
      (await fail(session, { cmd: "results.list", section: { normal: "+Z", at: 500 } })).message,
    ).toContain("misses the part")
    expect(
      (await fail(session, { cmd: "results.list", section: { through: [0, 0, 0] } })).code,
    ).toBe("InvalidCommand")
  })
})
