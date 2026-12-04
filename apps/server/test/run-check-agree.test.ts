import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Problem, StudyChecked } from "@loadpath/contracts"
import type { ShapeError } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import { example, fail, newSession, ok, tempDir } from "./helpers.ts"

/*
 * Every problem study.run would refuse before solving appears in study.check first, on the same
 * setup and with the same code. Run refuses up front with the check's problems (CheckFailed), so a
 * refusal found only later, in the request builder or the solver, is a check that is missing.
 *
 * The cases are keyed by every reason run can refuse outside checkStudy: a new face-shape misfit
 * (ShapeError) is a compile error here until it has a case.
 */

type Session = ReturnType<typeof newSession>

interface SavedItem {
  id: string
  command: Record<string, unknown>
}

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
  const saved = JSON.parse(await readFile(file, "utf8")) as { items: SavedItem[] }
  edit(saved.items)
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

type Case =
  | { readonly setup: () => Promise<Session>; readonly checkCode: Problem["code"] }
  | { readonly unreachable: string }

const CASES: { readonly [R in RunRefusal]: Case } = {
  AnalysisNotAvailable: {
    setup: () => build([{ cmd: "study.set", analysis: { type: "modal" } }]),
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
  // The solver's rigid-body refusal: a part free to turn about the pin holding it.
  RigidBodyMotion: {
    setup: () =>
      run([base[0], base[1], { cmd: "support.add", kind: "pinned", target: "hole1" }, base[4]]),
    checkCode: "UnderConstrained",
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
    const checked = (await ok(session, { cmd: "study.check" })).value as StudyChecked
    const problem = checked.problems.find((p) => p.code === checkCode)
    expect(problem, `check reports ${checkCode}`).toMatchObject({ severity: "error" })

    const error = await fail(session, { cmd: "study.run" })
    const refused =
      error.code === "CheckFailed"
        ? (error.details as { problems: Problem[] }).problems.map((p) => p.code)
        : [error.code]
    expect(refused).toContain(checkCode)
  })
})
