import { FaceIdSchema, type Selector, SelectorSchema, decodeOrError } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type NamedSet, loadGeometry, queryGeometry, resolveSelector } from "../src"
import { bracket } from "./fixtures"
import { expectFailure } from "./helpers"

const geometry = loadGeometry(bracket())

const selector = (json: unknown): Selector => {
  const r = decodeOrError(SelectorSchema, json, { what: "selector", code: "SelectorInvalid" })
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success
}

const mountSet: NamedSet = {
  name: "holes.mount",
  createdBy: { kind: "human", name: "Maya" },
  target: {
    selector: selector({ query: { kind: "hole" } }),
    members: [
      {
        label: "hole1",
        faces: [
          {
            id: FaceIdSchema.make("f9"),
            fingerprint: "",
            signature: { kind: "cylinder", area: 1, centroid: [0, 0, 0], radius: 3.3 },
          },
        ],
      },
      {
        label: "hole2",
        faces: [
          {
            id: FaceIdSchema.make("f11"),
            fingerprint: "",
            signature: { kind: "cylinder", area: 1, centroid: [0, 0, 0], radius: 3.3 },
          },
        ],
      },
    ],
    status: "ok",
  },
}

const ctx = { geometry, selections: [mountSet] }

const resolve = (json: unknown) => resolveSelector(selector(json), ctx)
const labels = (json: unknown) => {
  const r = resolve(json)
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success.map((m) => [m.label, m.faces.map((f) => f.id)])
}

describe("resolveSelector: names", () => {
  it("resolves features, aliases and face ids", () => {
    expect(labels("hole1")).toEqual([["hole1", ["f9", "f10"]]])
    expect(labels("face.top")).toEqual([["face.top", ["f8"]]])
    expect(labels("face.+Z")).toEqual([["face.top", ["f8"]]])
    expect(labels("f3")).toEqual([["f3", ["f3"]]])
  })

  it("resolves named sets, every member with [*], one with [n]", () => {
    expect(labels("holes.mount[*]").map(([l]) => l)).toEqual(["hole1", "hole2"])
    expect(labels("holes.mount").map(([l]) => l)).toEqual(["hole1", "hole2"])
    expect(labels("holes.mount[1]").map(([l]) => l)).toEqual(["hole2"])
  })

  it("rejects an out-of-range member with the valid range", () => {
    const e = expectFailure(resolve("holes.mount[2]"))
    expect(e._tag).toBe("SelectorUnresolved")
    expect(e.message).toContain("has 2 members (indices 0 to 1)")
    expect(e.fix).toContain('"holes.mount[1]"')
  })

  it("lists closest matches for an unknown name", () => {
    const e = expectFailure(resolve("hole3"))
    expect(e.message).toContain('Nothing is named "hole3"')
    expect(e.message).toContain('"hole1"')
    expect(e.fix).toContain("geometry.query")
  })

  it("offers the full name a short one is the end of: top is face.top", () => {
    const e = expectFailure(resolve("top"))
    expect(e.message).toContain('closest matches: "face.top"')
    expect(e.fix).toContain('such as "face.top"')
  })
})

describe("resolveSelector: explicit faces", () => {
  it("makes each face a member", () => {
    expect(labels({ faces: ["f1", "f3"] })).toEqual([
      ["f1", ["f1"]],
      ["f3", ["f3"]],
    ])
  })

  it("names unknown face ids", () => {
    const e = expectFailure(resolve({ faces: ["f1", "f99"] }))
    expect(e.message).toContain('"f99" does not exist')
    expect(e.message).toContain("12 faces")
  })
})

describe("resolveSelector: queries", () => {
  it("finds holes by diameter, exact and banded", () => {
    expect(labels({ query: { kind: "hole", diameter: "6.6 mm" } }).map(([l]) => l)).toEqual([
      "hole1",
      "hole2",
    ])
    expect(labels({ query: { kind: "hole", diameter: "6 mm ± 1 mm" } })).toHaveLength(2)
    expect(labels({ query: { kind: "hole", radius: "<4 mm" } })).toHaveLength(2)
  })

  it("explains which filter emptied the result and shows near misses", () => {
    const e = expectFailure(resolve({ query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } }))
    expect(e.message).toContain(
      "2 hole features matched so far, but none has diameter 8 mm ± 0.5 mm",
    )
    expect(e.message).toContain("hole1 (⌀6.6 mm)")
  })

  it("names the near misses' axes when the normal emptied the result, with a fix that fits", () => {
    // It said "Widen the normal band (e.g. "± 0.5 mm")" and named no candidate.
    const e = expectFailure(resolve({ query: { kind: "hole", normal: "+X" } }))
    expect(e.message).toMatch(/Closest candidates: hole1 \(axis [YZ]\)/)
    expect(e.fix).not.toContain("± 0.5 mm")
    expect(e.fix).toContain("normal")
  })

  it("filters planar faces by normal and keeps the largest", () => {
    expect(labels({ query: { kind: "plane", normal: "+Z" } }).map(([l]) => l)).toEqual(["f2", "f8"])
    expect(labels({ query: { kind: "plane", normal: "+Z", largest: 1 } }).map(([l]) => l)).toEqual([
      "f2",
    ])
    expect(labels({ query: { kind: "plane", normal: "+Z", smallest: 1 } }).map(([l]) => l)).toEqual(
      ["f8"],
    )
    // Without a kind, "normal" also matches cylinders whose axis is parallel to it.
    expect(labels({ query: { normal: "+Z", smallest: 1 } }).map(([l]) => l)).toEqual(["f9"])
  })

  it("orders by distance from a point and takes the closest", () => {
    expect(labels({ query: { near: [61, 20, 2.5], count: 1 } }).map(([l]) => l)).toEqual(["f3"])
    expect(labels({ query: { kind: "hole", near: [35, 30, 0] } }).map(([l]) => l)).toEqual([
      "hole2",
      "hole1",
    ])
  })

  it("filters areas with comparisons", () => {
    expect(labels({ query: { kind: "plane", area: "> 2000 mm^2" } }).map(([l]) => l)).toEqual([
      "f1",
      "f2",
    ])
    expect(labels({ query: { kind: "plane", area: ">= 2000 mm^2" } }).map(([l]) => l)).toEqual([
      "f1",
      "f2",
      "f6",
    ])
  })

  it("reports a kind the part does not have", () => {
    expect(expectFailure(resolve({ query: { kind: "boss" } })).message).toContain(
      "no boss features",
    )
  })
})

describe("queryGeometry", () => {
  it("lists every feature and named set when no target is given", () => {
    const r = queryGeometry(undefined, ctx)
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    expect(r.success.matches.map((m) => m.name)).toContain("hole2")
    expect(r.success.matches.find((m) => m.name === "hole1")).toMatchObject({
      kind: "hole",
      diameter: 6.6,
    })
    expect(r.success.namedSets).toEqual([{ name: "holes.mount", members: 2 }])
  })

  it("returns distances for near queries", () => {
    const r = queryGeometry(
      selector({ query: { kind: "hole", near: [35, 12, 2.5], count: 1 } }),
      ctx,
    )
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    expect(r.success.matches).toHaveLength(1)
    expect(r.success.matches[0]).toMatchObject({ name: "hole1", distance: 0, faces: ["f9", "f10"] })
  })
})
