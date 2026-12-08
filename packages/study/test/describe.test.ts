import { describe, expect, it } from "vitest"
import { type Study, describeCommand, describeEntry, describeItem, loadedGeometry } from "../src"
import { agent, twoWallFrame } from "./fixtures"
import { apply, applyAll, bracketStudy, withGeometry } from "./helpers"

describe("describeItem", () => {
  const study = applyAll(bracketStudy(), [
    { cmd: "load.add", kind: "pressure", target: "f3", value: "2 MPa" },
    { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
    { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+X" },
    {
      cmd: "load.add",
      kind: "remote",
      target: "face.+X",
      value: "200 N",
      direction: "-Z",
      point: [0, 0, 50],
    },
    {
      cmd: "load.add",
      kind: "force",
      target: { faces: ["f9", "f10"] },
      value: "5 kg",
      direction: [0, 0.6, -0.8],
    },
    { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" },
    { cmd: "item.suppress", id: "load-3", suppressed: true },
  ])
  const geometry = loadedGeometry(study)
  const sentences = study.items.map((i) => describeItem(i, geometry))

  it("writes one plain sentence per item", () => {
    expect(sentences).toEqual([
      "Fixed support on holes.mount[*] (the front hole in the base and the back hole in the base) “Bolt holes”",
      "Force 500 N on the top of the wall, −Z",
      "Pressure 2 MPa on the +X end of the base",
      "Gravity 9.81 m/s^2, −Z (suppressed)",
      "Bearing load 1 kN on the front hole in the base, +X",
      "Remote force 200 N on the +X end of the base, −Z, at (0, 0, 50) mm",
      "Force 5 kg (49.03 N) on the front hole in the base, (0, 0.6, −0.8)",
      "Mesh refinement 0.5 mm on the front hole in the base",
    ])
  })

  it("describes history entries with their author", () => {
    const entry = apply(study, { cmd: "material.assign", material: "petg" }, agent).entry
    expect(describeEntry(entry)).toBe(
      "Claude (agent): Changed material: Aluminium 6061-T6 → PETG (FDM printed)",
    )
  })
})

const sentence = (study: Study, json: unknown) => apply(study, json, agent).entry.sentence

describe("history sentences", () => {
  it("names the old and new value of every patched field", () => {
    const study = bracketStudy()
    expect(sentence(study, { cmd: "item.update", id: "load-1", patch: { value: "750 N" } })).toBe(
      "Updated the force on the top of the wall: 500 N → 750 N",
    )
    expect(
      sentence(study, {
        cmd: "item.update",
        id: "load-1",
        patch: { direction: "+X", target: "hole2", name: "Push" },
      }),
    ).toBe(
      "Updated the force on the top of the wall: direction −Z → +X, target the top of the wall → the back hole in the base, name none → “Push”",
    )
    expect(
      sentence(study, { cmd: "item.update", id: "support-1", patch: { kind: "pinned" } }),
    ).toBe("Updated Bolt holes: kind fixed → pinned")
  })

  it("says what criteria changed or were cleared", () => {
    const set = apply(bracketStudy(), {
      cmd: "study.set",
      targetSafetyFactor: 2,
      maxDisplacement: "0.5 mm",
    }).study
    expect(sentence(set, { cmd: "study.set", targetSafetyFactor: 3 })).toBe(
      "Changed target safety factor: 2 → 3",
    )
    expect(sentence(set, { cmd: "study.set", maxDisplacement: null })).toBe(
      "Cleared max displacement (was 0.5 mm)",
    )
  })

  it("says added, removed and suppressed items by their name, else what and where they are", () => {
    const study = bracketStudy()
    expect(
      sentence(study, { cmd: "load.add", kind: "pressure", target: "face.top", value: "1 MPa" }),
    ).toBe("Added pressure 1 MPa on the top of the wall")
    expect(sentence(study, { cmd: "item.remove", id: "load-1" })).toBe(
      "Removed force 500 N on the top of the wall, −Z",
    )
    expect(sentence(study, { cmd: "item.suppress", id: "load-1", suppressed: true })).toBe(
      "Suppressed the force on the top of the wall",
    )
  })

  it("says where several picked features are", () => {
    expect(
      sentence(withGeometry(), {
        cmd: "support.add",
        kind: "fixed",
        target: { names: ["hole1", "hole2"] },
      }),
    ).toBe("Added fixed support on the front hole in the base and the back hole in the base")
  })

  it("never spells a face id, however the faces were picked", () => {
    const faceId = /\bf\d+\b/
    const study = applyAll(bracketStudy(), [
      { cmd: "selection.name", name: "faces.clamp", target: { faces: ["f3", "f7"] } },
      { cmd: "selection.name", name: "faces.one", target: "f3" },
      {
        cmd: "selection.name",
        name: "faces.big",
        target: { query: { kind: "plane", largest: 3 } },
      },
      { cmd: "load.add", kind: "pressure", target: "f3", value: "2 MPa" },
      { cmd: "load.add", kind: "pressure", target: { faces: ["f3", "f9", "f10"] }, value: "1 MPa" },
      { cmd: "support.add", kind: "sliding", target: { names: ["f7", "face.top"] } },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "plane", largest: 2 } } },
      { cmd: "mesh.refine", target: { faces: ["f3"] }, size: "0.5 mm" },
      { cmd: "item.update", id: "load-2", patch: { target: { faces: ["f7"] } } },
      { cmd: "item.update", id: "load-2", patch: { target: "f3", value: "3 MPa" } },
      { cmd: "item.remove", id: "load-3" },
      { cmd: "selection.remove", name: "faces.one" },
    ])
    const sentences = [
      ...study.history.map(describeEntry),
      ...study.history.map((e) => describeCommand(e.cmd)),
      ...study.items.map((i) => describeItem(i, loadedGeometry(study))),
    ]
    expect(sentences.filter((s) => faceId.test(s))).toEqual([])
  })
})

describe("sentences for many faces", () => {
  // Naming 8 faces said "…, the top of the +X wall, … and 1 more": 4 places for 8 faces, and one
  // place said once for each face on it (PROBLEMS.md P7). Each place once, with its face count.
  const frame = withGeometry(twoWallFrame())
  const named = sentence(frame, {
    cmd: "selection.name",
    name: "rails.ends",
    target: { faces: ["f2", "f9", "f3", "f4", "f5", "f6", "f7", "f8"] },
  })

  it("says each place once and accounts for every face", () => {
    const places = named.replace(/^Named a set of faces: /, "").split(/, | and (?=\d+ more)/)
    expect(new Set(places).size).toBe(places.length)
    const faces = places.reduce((sum, p) => {
      const counted = /\((\d+) faces\)$|^(\d+) more faces?$/.exec(p)
      return sum + Number(counted?.[1] ?? counted?.[2] ?? 1)
    }, 0)
    expect(faces, named).toBe(8)
  })

  it("counts the faces on a place picked more than once", () => {
    expect(named).toContain("the top of the base (2 faces)")
    expect(named).toMatch(/ and 4 more faces$/)
  })
})

describe("describeCommand for a material", () => {
  it("names a library material by its name, not its id", () => {
    expect(describeCommand({ cmd: "material.assign", material: "al-6061-t6" })).toBe(
      "Set material Aluminium 6061-T6",
    )
  })

  it("keeps an id it does not know, quoted", () => {
    const unknown = { cmd: "material.assign", material: "unobtainium" } as unknown as Parameters<
      typeof describeCommand
    >[0]
    expect(describeCommand(unknown)).toBe('Set material "unobtainium"')
  })
})
