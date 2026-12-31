import { describe, expect, it } from "vitest"
import { type Study, checkStudy, loadIntoSupportNotes, loadedGeometry } from "../src"
import { twoWallFrame } from "./fixtures"
import { applyAll, withGeometry } from "./helpers"

/*
 * A load on the wrong face can pass with a huge safety factor, because little of the part carries
 * it. The setup check says so before the run; a result says it again, in the same words.
 */

/** The frame's left wall, held on its outer side, with a load on `target`. */
const frame = (target: string): Study =>
  applyAll(withGeometry(twoWallFrame()), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "f3" },
    { cmd: "load.add", kind: "force", target, value: "500 N", direction: "-Z" },
  ])

const notes = (study: Study) => {
  const geometry = loadedGeometry(study)
  if (geometry === null) throw new Error("no geometry")
  return loadIntoSupportNotes(study, geometry)
}

describe("a result's note that a load goes straight into its support", () => {
  it("is the setup check's own sentence", () => {
    const study = frame("f7")
    const warned = checkStudy(study).filter((p) => p.code === "LoadIntoSupport")
    expect(warned).toHaveLength(1)
    expect(notes(study)).toEqual(warned.map((p) => p.message))
  })

  it("is not there when the load goes through the part", () => {
    expect(notes(frame("f2"))).toEqual([])
  })
})
