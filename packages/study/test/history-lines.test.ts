import { type MutatingCommand, decodeCommand } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type Study, describeCommand, importGeometry } from "../src"
import { agent, bracket, human } from "./fixtures"
import { apply, withGeometry } from "./helpers"

/*
 * Every command's history line, pinned. These sentences are stored in study files and read by
 * people, so a refactor of how they are produced must not change one character. They name places
 * and the names people gave items, never a set name, a handle or an item id (plain-history.test.ts).
 */

const AT = new Date("2026-12-02T12:00:00.000Z")

/** Apply each command in turn; the sentence each one recorded. */
const lines = (start: Study, commands: readonly unknown[]): string[] => {
  let study = start
  return commands.map((command) => {
    const applied = apply(study, command, agent)
    study = applied.study
    return applied.entry.sentence
  })
}

const SCRIPT_FORCE = {
  cmd: "load.add",
  kind: "force",
  target: "face.top",
  value: "975 N",
  direction: "-Z",
} as const

const reimport = (study: Study, path: string): string =>
  importGeometry(study, { cmd: "geometry.import", path }, bracket({ path }), human, AT).entry
    .sentence

const SCRIPT: readonly unknown[] = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "material.assign", material: "petg" },
  {
    cmd: "material.assign",
    custom: { name: "Delrin", E: "3.1 GPa", nu: 0.35, density: "1.41 g/cm^3" },
  },
  { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole" } } },
  { cmd: "selection.name", name: "holes.mount", target: { names: ["hole1", "hole2"] } },
  { cmd: "selection.name", name: "faces.pick", target: { faces: ["f3", "f7"] } },
  { cmd: "selection.name", name: "faces.big", target: { query: ">Z[-2]" } },
  { cmd: "selection.remove", name: "faces.big" },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  { cmd: "support.add", kind: "sliding", target: "f6" },
  { cmd: "support.add", kind: "pinned", target: "hole2" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  { cmd: "load.add", kind: "force", target: "f3", value: "5 kg", direction: [0, 0.6, -0.8] },
  { cmd: "load.add", kind: "pressure", target: "faces.pick", value: "2 MPa" },
  { cmd: "load.add", kind: "gravity", value: "1 g", direction: "-Z" },
  { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+X" },
  {
    cmd: "load.add",
    kind: "remote",
    target: "face.+X",
    value: "200 N",
    direction: "-Z",
    point: [80, 20, 2.5],
    name: "Cable",
  },
  { cmd: "mesh.set", size: "fine" },
  { cmd: "mesh.set", size: "fine" },
  { cmd: "mesh.set", size: "2 mm" },
  { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" },
  { cmd: "mesh.refine", around: { center: [35, 12, 2], radius: "4 mm" }, size: "0.4 mm" },
  { cmd: "study.set", name: "Bracket" },
  { cmd: "study.set", name: "Bracket v2", targetSafetyFactor: 2, maxDisplacement: "0.5 mm" },
  { cmd: "study.set", targetSafetyFactor: 3 },
  { cmd: "study.set", targetSafetyFactor: 3 },
  { cmd: "study.set", targetSafetyFactor: null, maxDisplacement: null },
  { cmd: "study.set", maxDisplacement: null },
  { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
  { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
  { cmd: "item.update", id: "load-1", patch: { direction: "+X", target: "hole2", name: "Push" } },
  { cmd: "item.update", id: "load-1", patch: { name: "Pull" } },
  { cmd: "item.update", id: "load-6", patch: { point: [0, 0, 50] } },
  { cmd: "item.update", id: "support-1", patch: { kind: "pinned" } },
  { cmd: "item.update", id: "refine-1", patch: { size: "0.3 mm" } },
  {
    cmd: "item.update",
    id: "refine-2",
    patch: { around: { center: [35, 28, 2], radius: "3 mm" } },
  },
  { cmd: "item.update", id: "load-3", patch: { target: { faces: ["f7"] } } },
  { cmd: "item.suppress", id: "load-2", suppressed: true },
  { cmd: "item.suppress", id: "load-2", suppressed: false },
  { cmd: "item.remove", id: "load-2" },
  { cmd: "item.remove", id: "refine-2" },
  { cmd: "item.remove", id: "support-1" },
  { cmd: "study.new" },
]

describe("history lines", () => {
  it("says what every command did, in the words the study tree uses", () => {
    expect(lines(withGeometry(), SCRIPT)).toMatchInlineSnapshot(`
      [
        "Set material Aluminium 6061-T6",
        "Set material Aluminium 6061-T6",
        "Changed material: Aluminium 6061-T6 → PETG (FDM printed)",
        "Changed material: PETG (FDM printed) → Delrin",
        "Named a set of faces: the front hole in the base and the back hole in the base",
        "Named a set of faces again: the front hole in the base and the back hole in the base",
        "Named a set of faces: the +X end of the base and the inner face of the wall",
        "Named a set of faces: the top of the base",
        "Removed the named set of the top of the base",
        "Added Bolt holes: fixed support on the front hole in the base and the back hole in the base",
        "Added sliding support on the outer face of the wall",
        "Added pinned support on the back hole in the base",
        "Added force 500 N on the top of the wall, −Z",
        "Added force 5 kg (49.03 N) on the +X end of the base, (0, 0.6, −0.8)",
        "Added pressure 2 MPa on the +X end of the base and the inner face of the wall",
        "Added gravity 1 g, −Z",
        "Added bearing load 1 kN on the front hole in the base, +X",
        "Added Cable: remote force 200 N on the +X end of the base, −Z, at (80, 20, 2.5) mm",
        "Changed mesh size: auto → fine",
        "Set mesh size fine",
        "Changed mesh size: fine → 2 mm",
        "Added mesh refinement 0.5 mm on the front hole in the base",
        "Added mesh refinement 0.4 mm within 4 mm of (35, 12, 2)",
        "Set name "Bracket"",
        "Changed name: "Bracket" → "Bracket v2"; set target safety factor 2; set max displacement 0.5 mm",
        "Changed target safety factor: 2 → 3",
        "Set target safety factor 3",
        "Cleared target safety factor (was 3); cleared max displacement (was 0.5 mm)",
        "Cleared max displacement",
        "Updated the force on the top of the wall: 500 N → 750 N",
        "Updated the force on the top of the wall: 750 N (unchanged)",
        "Updated the force on the top of the wall: direction −Z → +X, target the top of the wall → the back hole in the base, name none → “Push”",
        "Updated Push: name “Push” → “Pull”",
        "Updated Cable: point (80, 20, 2.5) mm → (0, 0, 50) mm",
        "Updated Bolt holes: kind fixed → pinned",
        "Updated the mesh refinement on the front hole in the base: size 0.5 mm → 0.3 mm",
        "Updated the mesh refinement within 4 mm of (35, 12, 2): around 4 mm of (35, 12, 2) → 3 mm of (35, 28, 2)",
        "Updated the pressure on the +X end of the base and the inner face of the wall: target the +X end of the base and the inner face of the wall → the inner face of the wall",
        "Suppressed the force on the +X end of the base",
        "Restored the force on the +X end of the base",
        "Removed force 5 kg (49.03 N) on the +X end of the base, (0, 0.6, −0.8)",
        "Removed mesh refinement 0.4 mm within 3 mm of (35, 28, 2)",
        "Removed Bolt holes (pinned support on the front hole in the base and the back hole in the base)",
        "Started a new study on the same part",
      ]
    `)
  })

  // The report's history read "975 N → 1000 N" beside "1,204": a value is written as people type
  // it, but its number reads like every other number (contracts' tidyNumbers).
  it("groups the thousands of a value as it was typed", () => {
    const start = lines(withGeometry(), [
      { cmd: "load.add", kind: "force", target: "face.top", value: "975 N", direction: "-Z" },
    ])
    expect(start).toEqual(["Added force 975 N on the top of the wall, −Z"])
    const study = apply(withGeometry(), SCRIPT_FORCE, agent).study
    expect(
      lines(study, [
        { cmd: "item.update", id: "load-1", patch: { value: "1000 N" } },
        { cmd: "load.add", kind: "pressure", target: "face.top", value: "2500 kPa" },
      ]),
    ).toEqual([
      "Updated the force on the top of the wall: 975 N → 1,000 N",
      "Added pressure 2,500 kPa on the top of the wall",
    ])
  })

  it("says when the geometry was imported or replaced", () => {
    const first = withGeometry()
    expect([
      first.history[0]?.sentence,
      reimport(first, "bracket.step"),
      reimport(first, "bracket-v2.step"),
    ]).toMatchInlineSnapshot(`
      [
        "Imported geometry bracket.step",
        "Imported geometry bracket.step",
        "Replaced geometry bracket.step with bracket-v2.step",
      ]
    `)
  })

  it("describes a command alone, for history entries saved without a sentence", () => {
    const commands = [{ cmd: "geometry.import", path: "bracket.step" }, ...SCRIPT]
    expect(
      commands.map((c) => describeCommand(Result.getOrThrow(decodeCommand(c)) as MutatingCommand)),
    ).toMatchInlineSnapshot(`
      [
        "Imported geometry bracket.step",
        "Set material Aluminium 6061-T6",
        "Set material Aluminium 6061-T6",
        "Set material PETG (FDM printed)",
        "Set custom material Delrin",
        "Named a set of faces: holes",
        "Named a set of faces: 2 places",
        "Named a set of faces: 2 faces",
        "Named a set of faces: the faces a selector picks",
        "Removed a named set",
        "Added fixed support on a named set",
        "Added sliding support on 1 face",
        "Added pinned support on a hole",
        "Added force 500 N on the top face",
        "Added force 5 kg on 1 face",
        "Added pressure 2 MPa on a named set",
        "Added gravity 1 g, −Z",
        "Added bearing 1 kN on a hole",
        "Added remote 200 N on the +X face",
        "Set mesh size fine",
        "Set mesh size fine",
        "Set mesh size 2 mm",
        "Refined mesh to 0.5 mm on a hole",
        "Refined mesh to 0.4 mm within 4 mm of (35, 12, 2)",
        "Set name "Bracket"",
        "Set name "Bracket v2"; set target safety factor 2; set max displacement 0.5 mm",
        "Set target safety factor 3",
        "Set target safety factor 3",
        "Cleared target safety factor; cleared max displacement",
        "Cleared max displacement",
        "Updated a load: value",
        "Updated a load: value",
        "Updated a load: direction, target, name",
        "Updated a load: name",
        "Updated a load: point",
        "Updated a fixture: kind",
        "Updated a mesh control: size",
        "Updated a mesh control: around",
        "Updated a load: target",
        "Suppressed a load",
        "Restored a load",
        "Removed a load",
        "Removed a mesh control",
        "Removed a fixture",
        "Started a new study on the same part",
      ]
    `)
  })
})
