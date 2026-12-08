import { describe, expect, it } from "vitest"
import { rawIdsIn } from "../src"

const known = { sets: ["holes.root"], handles: ["hole1", "face.top", "faces.+X", "bolts1"] }

describe("rawIdsIn finds the ids a command uses in text a person reads", () => {
  it.each([
    ["Added Fixed-2: fixed support on the 8 root bolt holes", "Fixed-2"],
    ["Updated Mesh Control-1: size 0.5 mm → 0.3 mm", "Control-1"],
    ["Removed load-1", "load-1"],
    ["Added fixed support on f12", "f12"],
    ["Added fixed support on holes.root (the hole in the wall)", "holes.root"],
    ["Added fixed support on holes.root[*]", "holes.root"],
    ["Named faces.+X as a set", "faces.+X"],
    ["Added force 500 N on face.top, −Z", "face.top"],
    ["Named a set of faces: hole1", "hole1"],
    ['Named ">Z[-2]" as a set', ">Z"],
    ['Updated: around {"center":[1,2,3]}', '{"'],
  ])("in %j", (text, id) => {
    expect(rawIdsIn(text, known)).toContain(id)
  })

  it.each([
    "Added fixed support on the 8 bolt holes around the large bore",
    "Added force 500 N on the +X end of the base, −Z",
    "Set material Aluminium 6061-T6",
    "Imported geometry bracket.step",
    "Added Root joint bolts: fixed support on the front hole in the base",
  ])("finds none in %j", (text) => {
    expect(rawIdsIn(text, known)).toEqual([])
  })
})
