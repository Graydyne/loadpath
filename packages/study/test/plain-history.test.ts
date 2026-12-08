import { type MutatingCommand, decodeCommand } from "@loadpath/contracts"
import { type KnownIds, rawIdsIn } from "@loadpath/text"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type Study, attachGeometry, describeCommand, loadedGeometry } from "../src"
import { agent, bracket } from "./fixtures"
import { apply, withGeometry } from "./helpers"

/*
 * Undo, redo and the activity feed read each change's recorded sentence. A person reads it, so it
 * names places and the names people gave items, never an id a command uses: a named set
 * ("holes.mount"), a geometry handle ("hole1", "face.top"), a face id, an item id ("load-1") or
 * an item's numbered label ("Fixed-2"). Every mutating command is covered.
 */

/** Every set name and geometry handle `study` knows, on the part it has now. */
const knownIds = (study: Study, sets: readonly string[]): KnownIds => {
  const geometry = loadedGeometry(study)
  return {
    sets,
    handles:
      geometry === null
        ? []
        : [
            ...geometry.features.map((f) => f.name),
            ...geometry.places.features.keys(),
            ...geometry.places.groups.map((g) => g.handle),
          ],
  }
}

const SETS = ["holes.mount", "faces.pick", "faces.big", "holes.root"]

const COMMANDS: readonly unknown[] = [
  { cmd: "material.assign", material: "al-6061-t6" },
  {
    cmd: "material.assign",
    custom: { name: "Delrin", E: "3.1 GPa", nu: 0.35, density: "1.41 g/cm^3" },
  },
  { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole" } } },
  { cmd: "selection.name", name: "holes.mount", target: { names: ["hole1", "hole2"] } },
  { cmd: "selection.name", name: "faces.pick", target: { faces: ["f3", "f7"] } },
  { cmd: "selection.name", name: "faces.big", target: { query: ">Z[-2]" } },
  { cmd: "selection.remove", name: "faces.big" },
  { cmd: "selection.name", name: "holes.root", target: "hole1" },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  { cmd: "support.add", kind: "sliding", target: "f6" },
  { cmd: "support.add", kind: "fixed", target: "holes.root" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  { cmd: "load.add", kind: "pressure", target: "faces.pick", value: "2 MPa" },
  { cmd: "load.add", kind: "gravity", value: "1 g", direction: "-Z" },
  { cmd: "load.add", kind: "bearing", target: "hole2", value: "1 kN", direction: "+X" },
  {
    cmd: "load.add",
    kind: "force",
    target: "face.+X",
    value: "20 N",
    direction: { normal: "face.+X" },
  },
  {
    cmd: "load.add",
    kind: "remote",
    target: "face.+X",
    value: "200 N",
    direction: "-Z",
    point: [80, 20, 2.5],
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { patch: { on: "face.bottom", center: [15, 20, 0], radius: "2 mm" } },
    value: "10 N",
    direction: "+Z",
  },
  { cmd: "mesh.set", size: "fine" },
  { cmd: "mesh.refine", target: "holes.root", size: "0.5 mm" },
  { cmd: "mesh.refine", around: { center: [35, 12, 2], radius: "4 mm" }, size: "0.4 mm" },
  { cmd: "study.set", name: "Bracket", targetSafetyFactor: 2 },
  { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
  { cmd: "item.update", id: "load-1", patch: { target: "holes.root", direction: "+X" } },
  { cmd: "item.update", id: "load-2", patch: { target: "faces.pick" } },
  { cmd: "item.update", id: "load-6", patch: { point: [0, 0, 50] } },
  {
    cmd: "item.update",
    id: "refine-2",
    patch: { around: { center: [35, 28, 2], radius: "3 mm" } },
  },
  { cmd: "item.update", id: "support-3", patch: { kind: "pinned" } },
  { cmd: "item.suppress", id: "load-2", suppressed: true },
  { cmd: "item.suppress", id: "load-2", suppressed: false },
  { cmd: "item.remove", id: "load-2" },
  { cmd: "item.remove", id: "support-3" },
  { cmd: "item.remove", id: "refine-1" },
  { cmd: "item.remove", id: "support-2" },
]

/** Apply each command as the agent; each sentence with the ids that study knows. */
const sentences = (start: Study, commands: readonly unknown[]) => {
  let study = start
  return commands.map((command) => {
    const before = study
    study = apply(study, command, agent).study
    const sentence = study.history.at(-1)?.sentence ?? ""
    return { sentence, ids: rawIdsIn(sentence, knownIds(before, SETS)) }
  })
}

const plain = (lines: readonly { sentence: string; ids: readonly string[] }[]) =>
  lines.filter((l) => l.ids.length > 0)

/** A set and an item on hole 1, then hole 1 moved: both wait for selection.confirm. */
const moved = (): Study => {
  const study = [
    { cmd: "selection.name", name: "holes.root", target: "hole1" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "mesh.refine", target: "holes.root", size: "1 mm" },
  ].reduce<Study>((s, c) => apply(s, c, agent).study, withGeometry())
  const holes: readonly (readonly [number, number])[] = [
    [55, 12],
    [35, 28],
  ]
  return attachGeometry(study, bracket({ holes, idOffset: 20 })).study
}

/** The faces of the moved part's hole centred at (x, y). */
const holeAt = (study: Study, x: number, y: number): readonly string[] =>
  loadedGeometry(study)?.features.find(
    (f) =>
      f.kind === "hole" && Math.abs(f.axis.origin[0] - x) + Math.abs(f.axis.origin[1] - y) < 0.1,
  )?.faces ?? []

describe("change sentences in plain words", () => {
  it("names no set, handle, face or item id for any command", () => {
    expect(plain(sentences(withGeometry(), COMMANDS))).toEqual([])
  })

  it("names no id when a set or an item is confirmed after a re-import", () => {
    const study = moved()
    expect(study.selections[0]?.target.status).not.toBe("ok")
    expect(study.items[0]?.target?.status).not.toBe("ok")
    const confirms = [
      { cmd: "selection.confirm", target: { item: "support-1" }, faces: holeAt(study, 55, 12) },
      { cmd: "selection.confirm", target: { selection: "holes.root" }, faces: "best" },
    ]
    expect(plain(sentences(study, confirms))).toEqual([])
  })

  it("names no id in a sentence for a command alone, from files saved without sentences", () => {
    const study = withGeometry()
    const legacy = [{ cmd: "geometry.import", path: "bracket.step" }, ...COMMANDS].map((c) => {
      const sentence = describeCommand(Result.getOrThrow(decodeCommand(c)) as MutatingCommand)
      return { sentence, ids: rawIdsIn(sentence, knownIds(study, SETS)) }
    })
    expect(plain(legacy)).toEqual([])
  })
})
