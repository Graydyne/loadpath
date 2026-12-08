import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Problem } from "@loadpath/contracts"
import type { ShapeError } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import { answer, example, fail, newSession, ok, tempDir, problemsIn, valueOf } from "./helpers.ts"
import { Predicate } from "effect"

/*
 * Every problem study.run would refuse before solving appears in study.check first, on the same
 * setup and with the same code. Run refuses up front with the check's problems (CheckFailed), so a
 * refusal found only later, in the request builder or the solver, is a check that is missing.
 *
 * The cases are keyed by every reason run can refuse outside checkStudy: a new face-shape misfit
 * (ShapeError) is a compile error here until it has a case.
 */

type Session = ReturnType<typeof newSession>

type JsonObject = { [key: PropertyKey]: unknown }

/** An item of a saved study, as edited in place: its objects are the parsed file's own. */
interface SavedItem {
  readonly id: unknown
  readonly command: JsonObject
  readonly target: JsonObject | null
}

const objectAt = (value: unknown, what: string): JsonObject => {
  if (!Predicate.isObject(value)) throw new Error(`${what} is not an object`)
  return value
}

const listAt = (value: unknown, what: string): unknown[] => {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`)
  return value
}

const itemsOf = (saved: unknown): SavedItem[] =>
  listAt(objectAt(saved, "the saved study")["items"], "its items").map((value) => {
    const item = objectAt(value, "an item")
    const target = item["target"]
    return {
      id: item["id"],
      command: objectAt(item["command"], "its command"),
      target: target === null ? null : objectAt(target, "its target"),
    }
  })

const base = [
  { cmd: "geometry.import", path: example("l-bracket") },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "support.add", kind: "fixed", target: "hole3" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
] as const

const run = async (commands: readonly unknown[]): Promise<Session> => {
  const session = newSession()
  for (const c of commands) await ok(session, c)
  return session
}

const build = (commands: readonly unknown[]): Promise<Session> => run([...base, ...commands])

/** A setup that apply refuses today, as a study file written before it did: saved, edited, reopened. */
const fromOldFile = async (
  commands: readonly unknown[],
  edit: (items: SavedItem[]) => void,
  setup: (commands: readonly unknown[]) => Promise<Session> = build,
): Promise<Session> => {
  const session = await setup(commands)
  const file = join(tempDir(), "old.loadpath.json")
  await ok(session, { cmd: "study.save", path: file })
  const saved: unknown = JSON.parse(await readFile(file, "utf8"))
  edit(itemsOf(saved))
  await writeFile(file, JSON.stringify(saved))
  const reopened = newSession()
  await ok(reopened, { cmd: "study.open", path: file })
  return reopened
}

const itemOf = (items: SavedItem[], id: string): SavedItem => {
  const item = items.find((i) => i.id === id)
  if (item === undefined) throw new Error(`no ${id} in the saved study`)
  return item
}

type RunRefusal =
  | ShapeError["_tag"]
  | "AnalysisNotAvailable"
  | "RigidBodyMotion"
  | "MeshFaceMissing"
  | "DegenerateRemote"
  // A patch the mesher could not imprint: over its face's edge or a hole, or not on a flat face.
  | "PatchOffFace"
  | "PatchNeedsFlatFace"
  // A mesh too large for this computer's memory, refused before Gmsh starts.
  | "MeshTooLarge"

type Case =
  | { readonly setup: () => Promise<Session>; readonly checkCode: Problem["code"] }
  | { readonly unreachable: string }

const CASES: { readonly [R in RunRefusal]: Case } = {
  AnalysisNotAvailable: {
    setup: () => build([{ cmd: "study.set", analysis: { type: "thermal" } }]),
    checkCode: "AnalysisNotAvailable",
  },
  SlidingNeedsPlane: {
    setup: () =>
      fromOldFile([{ cmd: "support.add", kind: "fixed", target: "hole2" }], (items) => {
        itemOf(items, "support-3").command.kind = "sliding"
      }),
    checkCode: "SlidingNeedsPlane",
  },
  TargetNotCylindrical: {
    setup: () =>
      fromOldFile([{ cmd: "support.add", kind: "fixed", target: "face.bottom" }], (items) => {
        itemOf(items, "support-3").command.kind = "pinned"
      }),
    checkCode: "TargetNotCylindrical",
  },
  BearingAlongAxis: {
    setup: () =>
      fromOldFile(
        [{ cmd: "load.add", kind: "bearing", target: "hole2", value: "1 kN", direction: "+Z" }],
        (items) => {
          itemOf(items, "load-2").command.direction = "+Y"
        },
      ),
    checkCode: "BearingAlongAxis",
  },
  // The quarter-model cylinder's bore is a 90° arc facing (1, 1, 0); pushing it along +X is
  // past the 45° that contact pressure on it can turn.
  BearingFacesMissLoad: {
    setup: () =>
      fromOldFile(
        [
          { cmd: "geometry.import", path: example("thick-cylinder") },
          { cmd: "material.assign", material: "al-6061-t6" },
          { cmd: "load.add", kind: "bearing", target: "f6", value: "1 kN", direction: [1, 1, 0] },
        ],
        (items) => {
          itemOf(items, "load-1").command.direction = "+X"
        },
        run,
      ),
    checkCode: "BearingFacesMissLoad",
  },
  // A direction taken from the part keeps its faces; the file then asks for a direction those
  // faces do not give: normal to a hole, along a flat face.
  DirectionNotPlanar: {
    setup: () =>
      fromOldFile(
        [
          {
            cmd: "load.add",
            kind: "force",
            target: "face.top",
            value: "100 N",
            direction: { along: "hole2" },
          },
        ],
        (items) => {
          itemOf(items, "load-2").command.direction = { normal: "hole2" }
        },
      ),
    checkCode: "DirectionNotPlanar",
  },
  DirectionNoAxis: {
    setup: () =>
      fromOldFile(
        [
          {
            cmd: "load.add",
            kind: "force",
            target: "face.top",
            value: "100 N",
            direction: { normal: "face.top" },
          },
        ],
        (items) => {
          itemOf(items, "load-2").command.direction = { along: "face.top" }
        },
      ),
    checkCode: "DirectionNoAxis",
  },
  // A patch made to fit, then grown over the bottom's edges and holes in the file.
  PatchOffFace: {
    setup: () =>
      fromOldFile(
        [
          {
            cmd: "support.add",
            kind: "fixed",
            target: { patch: { on: "face.bottom", center: [30, 30, 0], radius: "4 mm" } },
          },
        ],
        (items) => {
          const item = itemOf(items, "support-3")
          for (const target of [item.command["target"], item.target?.["selector"]])
            objectAt(objectAt(target, "the target")["patch"], "its patch")["radius"] = "50 mm"
        },
      ),
    checkCode: "PatchOffFace",
  },
  PatchNeedsFlatFace: {
    setup: () =>
      fromOldFile(
        [
          {
            cmd: "support.add",
            kind: "fixed",
            target: { patch: { on: "face.bottom", center: [30, 30, 0], radius: "4 mm" } },
          },
        ],
        (items) => {
          // As if a re-import had matched the patch's face to a hole: the hole held by support-1.
          const [hole] = listAt(itemOf(items, "support-1").target?.["members"], "its members")
          const patched = itemOf(items, "support-3").target
          if (hole === undefined || patched === null) throw new Error("no targets")
          patched["members"] = [hole]
        },
      ),
    checkCode: "PatchNeedsFlatFace",
  },
  // The solver's rigid-body refusal: a part free to turn about the pin holding it.
  RigidBodyMotion: {
    setup: () =>
      run([base[0], base[1], { cmd: "support.add", kind: "pinned", target: "hole1" }, base[4]]),
    checkCode: "UnderConstrained",
  },
  // 0.01 mm on a 78 mm bracket: some 90 billion elements. An agent once asked for a mesh that
  // grew to 105 GB in two minutes; the check now says so before anything is meshed.
  MeshTooLarge: {
    setup: () => build([{ cmd: "mesh.set", size: "0.01 mm" }]),
    checkCode: "MeshTooLarge",
  },
  MeshFaceMissing: {
    unreachable:
      "the mesher dropped a face the study targets: a fault of the mesh, not the setup, known only after meshing",
  },
  DegenerateRemote: {
    unreachable:
      "a remote load on faces whose nodes lie on one line: a target is whole faces, and a face has area",
  },
}

const reachable = Object.entries(CASES).flatMap(([reason, c]) =>
  "setup" in c ? [[reason, c] as const] : [],
)

describe("session: run refuses nothing that check does not report first", () => {
  it.each(reachable)("%s", async (_, { setup, checkCode }) => {
    const session = await setup()
    const checked = await answer(session, { cmd: "study.check" })
    const problem = checked.problems.find((p) => p.code === checkCode)
    expect(problem, `check reports ${checkCode}`).toMatchObject({ severity: "error" })

    const error = await fail(session, { cmd: "study.run" })
    const refused =
      error.code === "CheckFailed" ? problemsIn(error).map((p) => p.code) : [error.code]
    expect(refused).toContain(checkCode)
  })
})

// A re-import that leaves a target waiting for confirmation is refused through the check too:
// the same problem, carrying the selection.confirm that settles it.
describe("session: run refuses a target waiting for confirmation only as check reports it", () => {
  it("re-import with a hole moved halfway to its neighbour", async () => {
    const session = await build([])
    await ok(session, {
      cmd: "geometry.import",
      path: join(
        import.meta.dirname,
        "..",
        "..",
        "..",
        "examples",
        "rematch",
        "l-bracket--hole-moved-far.step",
      ),
    })
    const checked = await answer(session, { cmd: "study.check" })
    const waiting = checked.problems.filter((p) => p.command?.cmd === "selection.confirm")
    expect(waiting.length).toBeGreaterThan(0)
    expect(waiting.every((p) => p.severity === "error")).toBe(true)
    const error = await fail(session, { cmd: "study.run" })
    expect(error.code).toBe("CheckFailed")
    const refused = problemsIn(error)
    expect(refused.filter((p) => p.command?.cmd === "selection.confirm")).toEqual(waiting)
  })
})

describe("study.converge before a run", () => {
  it("refuses with MeshStudyUnavailable, pointing to study.run, for a study that is ready", async () => {
    const session = await run(base)
    const error = await fail(session, { cmd: "study.converge", region: "peak" })
    expect(error.code).toBe("MeshStudyUnavailable")
    expect(error.fix).toContain('{"cmd":"study.run"}')
  })
})

// Spec 51: a material no solid can have is refused as a command and, saved in a file before the
// refusal, blocks Run through the check (S1); a material that is only implausible warns and runs
// (S2).
describe("session: material sanity agrees between check and run", () => {
  const impossible = { name: "Steel", E: "200 GPa", nu: 0.3, density: "7850 g/cm^3" }

  it("refuses an impossible material at entry, and blocks Run when a file holds one", async () => {
    const refused = await fail(await build([]), { cmd: "material.assign", custom: impossible })
    expect(refused.code).toBe("InvalidCommand")

    const session = await build([])
    const file = join(tempDir(), "old.loadpath.json")
    await ok(session, { cmd: "study.save", path: file })
    const saved: unknown = JSON.parse(await readFile(file, "utf8"))
    if (!Predicate.isObject(saved)) throw new Error("the saved study is not an object")
    const material = { cmd: "material.assign", custom: impossible }
    await writeFile(file, JSON.stringify({ ...saved, material }))
    const reopened = newSession()
    await ok(reopened, { cmd: "study.open", path: file })

    const checked = valueOf("study.check", await ok(reopened, { cmd: "study.check" }))
    const problem = checked.problems.find((p) => p.code === "SuspiciousMaterial")
    expect(problem).toMatchObject({ severity: "error" })
    expect(problem?.message).toContain("7.85 g/cm³")
    const error = await fail(reopened, { cmd: "study.run" })
    expect(error.code).toBe("CheckFailed")
    const codes = problemsIn(error).map((p) => p.code)
    expect(codes).toContain("SuspiciousMaterial")
  })

  it("runs with an implausible material, warning but not blocking", async () => {
    const session = await build([
      {
        cmd: "material.assign",
        custom: {
          name: "Steel",
          E: "29000 MPa",
          nu: 0.3,
          density: "7.85 g/cm^3",
          yield: "250 MPa",
        },
      },
      { cmd: "mesh.set", size: "4 mm" },
    ])
    const checked = valueOf("study.check", await ok(session, { cmd: "study.check" }))
    const warnings = checked.problems.filter((p) => p.code === "SuspiciousMaterial")
    expect(warnings.map((p) => p.severity)).toEqual(["warning"])
    await ok(session, { cmd: "study.run" })
  })
})
