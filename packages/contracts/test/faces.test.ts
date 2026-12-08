import { Result, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  type Axis,
  type FaceInfo,
  type FaceSignature,
  FaceIdSchema,
  FaceInfoSchema,
  type TargetSelector,
  TargetSelectorSchema,
  SelectorSchema,
  type Vec3,
  commandCatalog,
  decodeCommand,
  decodeOrError,
  encodeCommand,
  fingerprintOf,
  withFingerprint,
} from "../src"

const placed = { area: 12.34, centroid: [1.04, -0.04, -2.06] as Vec3 }
const identity = {
  id: FaceIdSchema.make("f1"),
  bbox: { min: [0, 0, 0], max: [1, 1, 1] },
  adjacent: [],
} satisfies Pick<FaceInfo, "id" | "bbox" | "adjacent">

// Type-level only: compiled, never called.
const narrows = (f: FaceInfo) => {
  // A face is not known to be a plane until its kind says so
  expectTypeOf(f).not.toHaveProperty("normal")
  if (f.kind === "plane") expectTypeOf(f.normal).toEqualTypeOf<readonly [number, number, number]>()
  if (f.kind === "cylinder") {
    expectTypeOf(f.axis).toEqualTypeOf<Axis>()
    expectTypeOf(f.radius).toEqualTypeOf<number>()
    expectTypeOf(f.concave).toEqualTypeOf<boolean>()
  }
  if (f.kind === "cone") {
    expectTypeOf(f.axis).toEqualTypeOf<Axis>()
    // A cone has no single radius.
    expectTypeOf(f).not.toHaveProperty("radius")
  }
  if (f.kind === "sphere") expectTypeOf(f.radius).toEqualTypeOf<number>()
  if (f.kind === "bspline" || f.kind === "other") {
    // A freeform face carries no axis.
    expectTypeOf(f).not.toHaveProperty("axis")
  }
}

describe("FaceInfo", () => {
  it("narrows on kind to that kind's fields", () => {
    expectTypeOf(narrows).toBeFunction()
    expectTypeOf<FaceInfo["persistentName"]>().toEqualTypeOf<string | undefined>()
  })

  it("rejects a plane without its normal and names the field", () => {
    const r = decodeOrError(
      FaceInfoSchema,
      { kind: "plane", ...placed, ...identity, fingerprint: "x" },
      { what: "face", code: "MesherOutputInvalid" },
    )
    expect(Result.isFailure(r) && r.failure.message).toContain('"normal" is required')
  })

  it("names the kinds when the kind is none of them", () => {
    const r = decodeOrError(
      FaceInfoSchema,
      { kind: "nurbs", ...placed, ...identity, fingerprint: "x" },
      { what: "face", code: "MesherOutputInvalid" },
    )
    expect(Result.isFailure(r) && r.failure.message).toContain(
      'field "kind" must be one of "plane", "cylinder", "cone", "sphere", "torus", "bspline"',
    )
  })
})

describe("fingerprintOf", () => {
  const cases: readonly [FaceSignature, string][] = [
    [{ kind: "plane", ...placed, normal: [0, 0, -1] }, "plane|12.3|1.0,0.0,-2.1|0.00|0.00|-1.00"],
    [
      {
        kind: "cylinder",
        ...placed,
        axis: { origin: [0, 0, 0], direction: [0, 1, 0] },
        radius: 4,
        concave: true,
      },
      "cylinder|12.3|1.0,0.0,-2.1|0.00|1.00|0.00|4.00",
    ],
    [
      {
        kind: "cone",
        ...placed,
        axis: { origin: [9, 9, 9], direction: [1, 0, 0] },
        concave: false,
      },
      "cone|12.3|1.0,0.0,-2.1|1.00|0.00|0.00",
    ],
    [{ kind: "sphere", ...placed, radius: 2.5, concave: false }, "sphere|12.3|1.0,0.0,-2.1|2.50"],
    [{ kind: "torus", ...placed }, "torus|12.3|1.0,0.0,-2.1"],
    [{ kind: "other", ...placed }, "other|12.3|1.0,0.0,-2.1"],
  ]

  it.each(cases)("fingerprints %j as the importer always has", (signature, expected) => {
    expect(fingerprintOf(signature)).toBe(expected)
  })

  it("never writes a signed zero, and keeps the sign of a small component", () => {
    const tilted = {
      kind: "plane",
      area: 1,
      centroid: [-0.04, 0, 0],
      normal: [-0.05, 0, 1],
    } as const
    expect(fingerprintOf(tilted)).toBe("plane|1.0|0.0,0.0,0.0|-0.05|0.00|1.00")
  })

  it("is what withFingerprint gives a face, so a face cannot carry another one", () => {
    const face = withFingerprint({
      kind: "sphere",
      ...placed,
      ...identity,
      radius: 1,
      concave: true,
    })
    expect(face.fingerprint).toBe(fingerprintOf(face))
  })
})

const decoded = (json: unknown) => {
  const r = decodeCommand(json)
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success
}

const targetOf = (target: unknown): TargetSelector => {
  const r = decodeCommand({ cmd: "support.add", kind: "fixed", target })
  if (Result.isFailure(r) || r.success.cmd !== "support.add") throw new Error("no decode")
  return r.success.target
}

describe("selector by-tag", () => {
  /** Every selector in every catalog example, plus the forms the examples miss. */
  const examples = [
    ...commandCatalog.flatMap((spec) => spec.examples),
    { cmd: "support.add", kind: "fixed", target: { faces: ["f12", "f13"] } },
    { cmd: "support.add", kind: "fixed", target: { names: ["hole1", "holes.mount[0]"] } },
    { cmd: "support.add", kind: "fixed", target: { query: ">Z[-2]" } },
    {
      cmd: "support.add",
      kind: "fixed",
      target: { patch: { on: "face.top", center: [1, 2, 3], radius: "5 mm" } },
    },
    {
      cmd: "load.add",
      kind: "pressure",
      value: "2 MPa",
      target: { patch: { on: "f12", center: [1, 2, 3], size: ["20 mm", "10 mm"] } },
    },
    { cmd: "mesh.refine", around: { center: [1, 2, 3], radius: "5 mm" }, size: "0.5 mm" },
  ]

  it("encodes every selector to the bytes it was written as", () => {
    for (const example of examples) {
      if (!("target" in example) || typeof example.target !== "object") continue
      const command = decoded(example)
      if (!("target" in command) || command.target === null) throw new Error("no target")
      // view.focus and selection.set also take spot names and item ids: checked below.
      // selection.confirm's target names a set or an item, not faces; shell.set and beam.set
      // also take "all".
      if (
        command.cmd === "view.focus" ||
        command.cmd === "selection.set" ||
        command.cmd === "selection.confirm" ||
        command.cmd === "shell.set" ||
        command.cmd === "beam.set"
      )
        continue
      expect(JSON.stringify(Schema.encodeSync(TargetSelectorSchema)(command.target))).toBe(
        JSON.stringify(example.target),
      )
    }
  })

  it("encodes every command to JSON that decodes back to the same command", () => {
    for (const example of examples) {
      const wire = encodeCommand(decoded(example))
      expect(JSON.stringify(wire)).not.toContain('"by"')
      expect(encodeCommand(decoded(wire))).toEqual(wire)
    }
  })

  it("decodes each selector form with its own tag", () => {
    expect(targetOf("hole1").by).toBe("name")
    expect(targetOf({ faces: ["f1"] }).by).toBe("faces")
    expect(targetOf({ names: ["hole1"] }).by).toBe("names")
    expect(targetOf({ query: { kind: "hole" } }).by).toBe("query")
  })

  it("keeps by out of every published JSON Schema", () => {
    for (const spec of commandCatalog) expect(JSON.stringify(spec.jsonSchema)).not.toContain('"by"')
  })

  it("refuses a selector whose tag disagrees with its shape", () => {
    expect(() =>
      Schema.encodeUnknownSync(SelectorSchema)({
        by: "faces",
        names: [{ by: "name", name: "a", member: null }],
      }),
    ).toThrow()
  })
})
