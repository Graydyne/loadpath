import { describe, expect, it } from "vitest"
import { Result } from "effect"
import {
  type Study,
  attachGeometry,
  checkStudy,
  findItem,
  itemsOf,
  parseStudy,
  serializeStudy,
  targetFaces,
} from "../src"
import { bracket } from "./fixtures"
import { applyAll, expectFailure, tryApply, withGeometry } from "./helpers"
import { editFileItems } from "./json"
import { ItemIdSchema } from "@loadpath/contracts"

/*
 * Re-matching never moves a target to the wrong face without asking: a look-alike it might be
 * on waits for selection.confirm, study.check reports it as an error (so study.run refuses), and
 * only a confirmation settles it.
 */

const FACE_ID = /\bf\d+\b/

/** Hole 1 at (35, 12) held, hole 2 at (35, 28) refined: two look-alike holes, 16 mm apart. */
const twoHoles = (): Study =>
  applyAll(withGeometry(), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "mesh.refine", target: "hole2", size: "1 mm" },
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  ])

/** Hole 1 moved 20 mm to (55, 12): Fixed-1 waits on it as a guess. */
const movedFar = (): Study =>
  attachGeometry(
    twoHoles(),
    bracket({
      holes: [
        [55, 12],
        [35, 28],
      ],
      idOffset: 20,
    }),
  ).study

const statusOf = (study: Study, id: string) =>
  findItem(study, ItemIdSchema.make(id))?.target?.status

/** The faces of the hole of the new part centred at (x, y). */
const holeAt = (study: Study, x: number, y: number): readonly string[] => {
  if (study.geometry.status !== "loaded") throw new Error("no geometry")
  const hole = study.geometry.geometry.features.find(
    (f) =>
      f.kind === "hole" && Math.abs(f.axis.origin[0] - x) + Math.abs(f.axis.origin[1] - y) < 0.1,
  )
  if (hole === undefined) throw new Error(`no hole at ${x}, ${y}`)
  return hole.faces
}

describe("re-matching look-alike faces", () => {
  it("lets neither target quietly take the hole that survives when one is deleted and the other moves between them", () => {
    const { study } = attachGeometry(twoHoles(), bracket({ holes: [[35, 20]], idOffset: 40 }))
    const survivor = holeAt(study, 35, 20)
    for (const id of ["support-1", "refine-1"]) {
      const target = findItem(study, ItemIdSchema.make(id))?.target
      const onSurvivor =
        target !== undefined &&
        target !== null &&
        targetFaces(target).every((f) => survivor.includes(f))
      expect(target?.status === "ok" && onSurvivor, `${id} silently on the survivor`).toBe(false)
    }
  })

  it("offers both of two mirror-image holes that replace one, and picks neither", () => {
    const one = applyAll(withGeometry(bracket({ holes: [[35, 20]] })), [
      { cmd: "support.add", kind: "fixed", target: "hole1" },
    ])
    const { study, report } = attachGeometry(
      one,
      bracket({
        holes: [
          [35, 12],
          [35, 28],
        ],
      }),
    )
    expect(statusOf(study, "support-1")).toBe("needs-confirmation")
    const offered = report.ambiguous[0]?.candidates.map((c) => c.faces.toSorted().join(","))
    expect(offered).toContain(holeAt(study, 35, 12).toSorted().join(","))
    expect(offered).toContain(holeAt(study, 35, 28).toSorted().join(","))
  })

  it("keeps a hole moved far from where it was as a guess to confirm, never an automatic match", () => {
    const moved = bracket({
      holes: [
        [55, 12],
        [35, 28],
      ],
      idOffset: 20,
    })
    const { study, report } = attachGeometry(twoHoles(), moved)
    expect(statusOf(study, "refine-1")).toBe("ok")
    expect(statusOf(study, "support-1")).toBe("needs-confirmation")
    const support = itemsOf(study, "support")[0]
    expect(support && targetFaces(support.target)).toEqual(holeAt(study, 55, 12))
    expect(report.ambiguous[0]).toMatchObject({
      target: { item: "support-1" },
      was: "the front hole in the base",
    })
  })
})

describe("study.check after a re-import", () => {
  it("reports a target waiting for confirmation as an error, in words, with the confirm command", () => {
    const study = movedFar()
    const problem = checkStudy(study).find((p) => p.items?.includes(ItemIdSchema.make("support-1")))
    expect(problem).toMatchObject({ code: "SelectorUnresolved", severity: "error" })
    expect(problem?.message).toContain("the front hole in the base")
    expect(problem?.message).not.toMatch(FACE_ID)
    expect(problem?.command).toEqual({
      cmd: "selection.confirm",
      target: { item: "support-1" },
      faces: "best",
    })
    expect(problem?.fix).toContain("selection.confirm")
  })

  it("names what a lost target was on", () => {
    const { study } = attachGeometry(twoHoles(), bracket({ holes: [[35, 28]], idOffset: 60 }))
    const problem = checkStudy(study).find((p) => p.items?.includes(ItemIdSchema.make("support-1")))
    expect(statusOf(study, "support-1")).toBe("lost")
    expect(problem?.message).toContain("lost its faces")
    expect(problem?.message).toContain("was on the front hole in the base")
    expect(problem?.message).not.toMatch(FACE_ID)
  })
})

describe("selection.confirm", () => {
  it("settles a waiting target on the faces given, and the check clears", () => {
    const study = movedFar()
    const faces = holeAt(study, 55, 12)
    const result = tryApply(study, {
      cmd: "selection.confirm",
      target: { item: "support-1" },
      faces,
    })
    if (Result.isFailure(result)) throw new Error(result.failure.message)
    const next = result.success.study
    expect(statusOf(next, "support-1")).toBe("ok")
    expect(checkStudy(next).filter((p) => p.code === "SelectorUnresolved")).toEqual([])
    expect(result.success.entry.sentence).toMatch(
      /^Confirmed the fixed support on the .*hole in the base$/,
    )
    expect(result.success.entry.sentence).not.toMatch(FACE_ID)
  })

  it("accepts the best guess without naming a face", () => {
    const study = movedFar()
    const next = applyAll(study, [
      { cmd: "selection.confirm", target: { item: "support-1" }, faces: "best" },
    ])
    expect(statusOf(next, "support-1")).toBe("ok")
    const support = itemsOf(next, "support")[0]
    expect(support && targetFaces(support.target)).toEqual(holeAt(study, 55, 12))
  })

  it("takes a selector for where the target goes, as an agent finds faces", () => {
    const study = movedFar()
    const next = applyAll(study, [
      {
        cmd: "selection.confirm",
        target: { item: "support-1" },
        faces: { query: { kind: "hole", near: [55, 12, 0], count: 1 } },
      },
    ])
    expect(statusOf(next, "support-1")).toBe("ok")
    const support = itemsOf(next, "support")[0]
    expect(support && targetFaces(support.target)).toEqual(holeAt(study, 55, 12))
  })

  it("has no best guess for a lost target, and says to name its faces", () => {
    const { study } = attachGeometry(twoHoles(), bracket({ holes: [[35, 28]], idOffset: 60 }))
    const e = expectFailure(
      tryApply(study, { cmd: "selection.confirm", target: { item: "support-1" }, faces: "best" }),
    )
    expect(e.message).toContain("no guess")
    expect(e.fix).toContain("query")
  })

  it("puts a lost target on the faces it belongs on now", () => {
    const { study } = attachGeometry(twoHoles(), bracket({ holes: [[35, 28]], idOffset: 60 }))
    const next = applyAll(study, [
      { cmd: "selection.confirm", target: { item: "support-1" }, faces: holeAt(study, 35, 28) },
    ])
    expect(statusOf(next, "support-1")).toBe("ok")
  })

  it("refuses a target that is not waiting, and points at item.update", () => {
    const e = expectFailure(
      tryApply(twoHoles(), {
        cmd: "selection.confirm",
        target: { item: "support-1" },
        faces: ["f9"],
      }),
    )
    expect(e.message).toContain("not waiting for confirmation")
    expect(e.fix).toContain("item.update")
  })

  it("refuses faces the part does not have", () => {
    const e = expectFailure(
      tryApply(movedFar(), {
        cmd: "selection.confirm",
        target: { item: "support-1" },
        faces: ["f999"],
      }),
    )
    expect(e._tag).toBe("SelectorUnresolved")
  })

  it("confirms a named set, and what follows the set with it", () => {
    const study = applyAll(withGeometry(), [
      { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole" } } },
      { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
    ])
    const after = attachGeometry(
      study,
      bracket({
        holes: [
          [55, 12],
          [35, 28],
        ],
        idOffset: 20,
      }),
    ).study
    expect(after.selections[0]?.target.status).toBe("needs-confirmation")
    expect(statusOf(after, "support-1")).toBe("needs-confirmation")
    const item = expectFailure(
      tryApply(after, { cmd: "selection.confirm", target: { item: "support-1" }, faces: ["f29"] }),
    )
    expect(item.fix).toContain('"selection":"holes.mount"')
    const faces = [...holeAt(after, 55, 12), ...holeAt(after, 35, 28)]
    const next = applyAll(after, [
      { cmd: "selection.confirm", target: { selection: "holes.mount" }, faces },
    ])
    expect(next.selections[0]?.target.status).toBe("ok")
    expect(next.selections[0]?.target.members.length).toBe(2)
    expect(statusOf(next, "support-1")).toBe("ok")
    expect(checkStudy(next).filter((p) => p.code === "SelectorUnresolved")).toEqual([])
  })
})

describe("study files keep what waits", () => {
  it("saves and reopens a waiting target with its candidates and what it was on", () => {
    const study = attachGeometry(
      twoHoles(),
      bracket({
        holes: [
          [55, 12],
          [35, 28],
        ],
        idOffset: 20,
      }),
    ).study
    const reopened = parseStudy(serializeStudy(study))
    if (Result.isFailure(reopened)) throw new Error(reopened.failure.message)
    const before = findItem(study, ItemIdSchema.make("support-1"))?.target
    const after = findItem(reopened.success, ItemIdSchema.make("support-1"))?.target
    expect(after).toEqual(before)
  })

  it("reads a waiting target from a file written before reviews, naming it from its shape", () => {
    const study = attachGeometry(
      twoHoles(),
      bracket({
        holes: [
          [55, 12],
          [35, 28],
        ],
        idOffset: 20,
      }),
    ).study
    const file = editFileItems(serializeStudy(study), (i) =>
      i.target === undefined || i.target === null
        ? i
        : {
            ...i,
            target: Object.fromEntries(
              Object.entries(i.target).filter(([k]) => k !== "was" && k !== "candidates"),
            ),
          },
    )
    const reopened = parseStudy(file)
    if (Result.isFailure(reopened)) throw new Error(reopened.failure.message)
    const target = findItem(reopened.success, ItemIdSchema.make("support-1"))?.target
    expect(target?.status).toBe("needs-confirmation")
    expect(target?.status === "needs-confirmation" && target.was).toMatch(/round face at/)
  })
})
