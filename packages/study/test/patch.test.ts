import { describe, expect, it } from "vitest"
import { FaceIdSchema } from "@loadpath/contracts"
import { checkStudy, emptyStudy, importGeometry, itemsOf, targetFaces } from "../src"
import type { Study } from "../src"
import { bracket, human } from "./fixtures"
import { applyAll, expectFailure, tryApply } from "./helpers"

/*
 * A patch: part of one flat face that supports and loads can act on. These tests use the
 * bracket's bottom face (z = 0, 60 × 40 mm, holes ⌀6.6 at (35, 12) and (35, 28)), drawn as a
 * 1 mm grid of triangles with the holes left out, as the mesher's tessellation leaves them out.
 */

type Hole = readonly [number, number]

const drawnBottom = (holes: readonly Hole[]) => {
  const corners: number[] = []
  for (let x = 0; x < 60; x++)
    for (let y = 0; y < 40; y++) {
      if (holes.some(([hx, hy]) => Math.hypot(x + 0.5 - hx, y + 0.5 - hy) < 3.3)) continue
      corners.push(x, y, 0, x + 1, y, 0, x + 1, y + 1, 0, x, y, 0, x + 1, y + 1, 0, x, y + 1, 0)
    }
  return new Map([[FaceIdSchema.make("f1"), new Float32Array(corners)]])
}

const AT = new Date("2026-12-07T12:00:00.000Z")
const HOLES: readonly Hole[] = [
  [35, 12],
  [35, 28],
]

const withPart = (holes: readonly Hole[] = HOLES, study?: Study): Study =>
  importGeometry(study ?? emptyStudy, part(), bracket({ holes }), human, AT, drawnBottom(holes))
    .study

const part = () => ({ cmd: "geometry.import" as const, path: "bracket.step" })

const disc = (center: readonly [number, number, number], radius: string, on = "face.bottom") => ({
  patch: { on, center, radius },
})

/** The problem codes of a patch support and a patch load at `loadAt` on the bottom face. */
const codesWithLoadAt = (loadAt: readonly [number, number, number]) =>
  checkStudy(
    applyAll(withPart(), [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: disc([10, 20, 0], "5 mm") },
      {
        cmd: "load.add",
        kind: "force",
        target: disc(loadAt, "5 mm"),
        value: "100 N",
        direction: "+Z",
      },
    ]),
  ).map((p) => p.code)

describe("patch targets", () => {
  it("holds part of a face, resolved to that face and described without face ids", () => {
    const result = tryApply(withPart(), {
      cmd: "support.add",
      kind: "fixed",
      target: disc([15, 20, 0], "5 mm"),
    })
    if (result._tag === "Failure") throw new Error(result.failure.message)
    const [support] = itemsOf(result.success.study, "support")
    expect(support === undefined ? [] : targetFaces(support.target)).toEqual(["f1"])
    expect(result.success.entry.sentence).toContain("a 5 mm radius patch on")
    expect(result.success.entry.sentence).not.toMatch(/\bf\d+\b/)
  })

  it("takes a rectangle too", () => {
    const result = tryApply(withPart(), {
      cmd: "load.add",
      kind: "pressure",
      value: "2 MPa",
      target: { patch: { on: "face.bottom", center: [15, 20, 0], size: ["20 mm", "10 mm"] } },
    })
    expect(result._tag).toBe("Success")
  })

  it("refuses a patch over the edge of its face, with the largest radius that fits", () => {
    const error = expectFailure(
      tryApply(withPart(), { cmd: "support.add", kind: "fixed", target: disc([3, 20, 0], "5 mm") }),
    )
    expect(error._tag).toBe("PatchOffFace")
    expect(error.message).toContain("runs off the")
    expect(error.message).not.toMatch(/\bf\d+\b/)
    expect(error.fix).toMatch(/at most 2\.9\d* mm|at most 2\.97 mm/)
  })

  it("refuses a patch over a hole in its face", () => {
    const over = expectFailure(
      tryApply(withPart(), {
        cmd: "support.add",
        kind: "fixed",
        target: disc([30, 12, 0], "4 mm"),
      }),
    )
    expect(over._tag).toBe("PatchOffFace")
    const inside = expectFailure(
      tryApply(withPart(), {
        cmd: "support.add",
        kind: "fixed",
        target: disc([35, 12, 0], "1 mm"),
      }),
    )
    expect(inside.message).toContain("centre is not on")
  })

  it("refuses a centre off the face's plane", () => {
    const error = expectFailure(
      tryApply(withPart(), {
        cmd: "support.add",
        kind: "fixed",
        target: disc([15, 20, 2], "5 mm"),
      }),
    )
    expect(error._tag).toBe("PatchOffFace")
  })

  it("refuses a patch on anything but one flat face", () => {
    const error = expectFailure(
      tryApply(withPart(), {
        cmd: "support.add",
        kind: "fixed",
        target: disc([35, 12, 2], "1 mm", "hole1"),
      }),
    )
    expect(error._tag).toBe("PatchNeedsFlatFace")
  })

  it("decodes only one of radius and size", () => {
    const error = expectFailure(
      tryApply(withPart(), {
        cmd: "support.add",
        kind: "fixed",
        target: {
          patch: { on: "face.bottom", center: [15, 20, 0], radius: "2 mm", size: ["1 mm", "1 mm"] },
        },
      }),
    )
    expect(error._tag).toBe("InvalidCommand")
  })

  it("does not call two patches apart on one face a load on a support", () => {
    expect(codesWithLoadAt([50, 20, 0])).not.toContain("LoadOnSupportedFace")
    expect(codesWithLoadAt([14, 20, 0])).toContain("LoadOnSupportedFace")
  })

  it("moves the patch with its face on re-import, and reports it first when it no longer fits", () => {
    const study = applyAll(withPart(), [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: disc([15, 20, 0], "5 mm") },
      { cmd: "load.add", kind: "force", target: "face.top", value: "100 N", direction: "-Z" },
    ])
    expect(checkStudy(study)).toEqual([])
    // The holes move under the patch: the bottom face is the same size, so it re-matches.
    const moved = withPart(
      [
        [15, 20],
        [45, 20],
      ],
      study,
    )
    const problems = checkStudy(moved)
    expect(problems[0]?.code).toBe("PatchOffFace")
    expect(problems[0]?.severity).toBe("error")
    expect(problems[0]?.items).toEqual(["support-1"])
  })

  it("carries the centre with a face that moved", () => {
    const study = applyAll(withPart(), [
      { cmd: "support.add", kind: "fixed", target: disc([30, 20, 5], "4 mm", "f2") },
    ])
    const thicker = importGeometry(study, part(), bracket({ thickness: 8 }), human, AT).study
    const [support] = itemsOf(thicker, "support")
    const selector = support?.target.selector
    expect(selector?.by === "patch" ? selector.patch.center : null).toEqual([30, 20, 8])
  })
})
