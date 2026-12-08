import { describe, expect, it } from "@effect/vitest"
import {
  ISSUE_TRACKER_NEW,
  VersionSchema,
  loadpathError,
  IssueDraftSchema,
} from "@loadpath/contracts"
import { Effect, Layer, Schema } from "effect"
import { type Privacy, ISSUE_FILE, MAX_URL_LENGTH, Mesher, makeSession } from "../src/index.ts"
import { memoryDisk, stubSolver } from "./memory.ts"

/*
 * diagnostics.report at the session's boundary: what a draft issue holds, that it holds nothing
 * private, and that it is only ever a link or a file for the person to file.
 */

const maya = { kind: "human", name: "Maya" } as const
const claude = { kind: "agent", name: "Claude" } as const
const TOKEN = "9f2c4e1d8a7b6c5d4e3f2a1b0c9d8e7f"
const privacy: Privacy = {
  home: "/Users/maya",
  user: "maya",
  secrets: [`{"port":7878,"token":"${TOKEN}","pid":42}\n`],
}

/** A mesher that fails the way gmsh does, with a log that names the user's files and token. */
const failingImport = (log: string) =>
  Layer.succeed(Mesher, {
    importPart: (path) =>
      Effect.fail(
        loadpathError(
          "GeometryImportFailed",
          `OpenCASCADE could not read ${path}.`,
          "Re-export the part as STEP AP214 and import it again.",
          { log },
        ),
      ),
    healPart: () => Effect.die(new Error("healing is not part of this test")),
  })

const solver = stubSolver({
  toolVersions: Effect.succeed({
    loadpath: VersionSchema.make("0.0.0"),
    ccx: VersionSchema.make("2.24"),
    linearSolvers: ["pastix", "spooles"] as const,
    gmsh: VersionSchema.make("4.15.2"),
    occ: VersionSchema.make("8.0.2"),
  }),
})

const LOG = [
  "stage: reading the STEP file",
  "Info: Reading '/Users/maya/parts/bracket.step'",
  `Using token ${TOKEN} for the app`,
  "Error: Unknown entity type in /Users/maya/parts/bracket.step; maya's session",
].join("\n")

const session = (log = LOG) => {
  const disk = memoryDisk()
  const layer = Layer.mergeAll(disk.layer, failingImport(log), solver)
  return {
    disk,
    make: makeSession({
      workDir: "/Users/maya/study",
      scratchDir: "/scratch",
      sweepLimit: 25,
      allowedRoots: [],
      samplesDir: "/no-samples",
      recovery: null,
      privacy: () => privacy,
    }).pipe(Effect.provide(layer)),
  }
}

const draft = (
  s: Effect.Success<ReturnType<typeof session>["make"]>,
  command: unknown,
  author: unknown = maya,
) =>
  Effect.promise(async () => {
    const reply = await s.execute(command, author)
    if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`)
    return Schema.decodeUnknownSync(IssueDraftSchema)(reply.value)
  })

describe("diagnostics.report", () => {
  it.effect("drafts the failing command, its error, the log tail and the toolchain", () =>
    Effect.gen(function* () {
      const s = yield* session().make
      yield* Effect.promise(() =>
        s.execute({ cmd: "geometry.import", path: "/Users/maya/parts/bracket.step" }, maya),
      )
      const issue = yield* draft(s, {
        cmd: "diagnostics.report",
        what: "Import fails on my bracket",
      })
      expect(issue.title).toBe("Import fails on my bracket")
      expect(issue.body).toContain('{"cmd":"geometry.import","path":"~/parts/bracket.step"}')
      expect(issue.body).toContain(
        "Error `GeometryImportFailed`: OpenCASCADE could not read ~/parts/bracket.step.",
      )
      expect(issue.body).toContain("## Mesher log (last 60 lines)")
      expect(issue.body).toContain(
        "Error: Unknown entity type in ~/parts/bracket.step; <user>'s session",
      )
      expect(issue.body).toContain(
        "Installed: Loadpath 0.0.0 · CalculiX 2.24 (PaStiX, SPOOLES) · Gmsh 4.15.2 · OpenCASCADE 8.0.2",
      )
      expect(issue.body).toContain("No run has finished in this session.")
    }),
  )

  it.effect("holds no home path, no user name and no token, in the body or the link", () =>
    Effect.gen(function* () {
      const s = yield* session().make
      yield* Effect.promise(() =>
        s.execute({ cmd: "geometry.import", path: "/Users/maya/parts/bracket.step" }, maya),
      )
      const issue = yield* draft(s, { cmd: "diagnostics.report", what: "maya: import fails" })
      for (const text of [
        issue.title,
        issue.body,
        decodeURIComponent(issue.url.replaceAll("+", " ")),
      ]) {
        expect(text).not.toMatch(/\/Users\/maya/)
        expect(text).not.toMatch(/\bmaya\b/i)
        expect(text).not.toContain(TOKEN)
      }
    }),
  )

  it.effect("is a link to the tracker's new-issue page, which an agent can only hand on", () =>
    Effect.gen(function* () {
      const s = yield* session().make
      const issue = yield* draft(s, { cmd: "diagnostics.report", what: "Something is off" }, claude)
      expect(issue.url.startsWith(`${ISSUE_TRACKER_NEW}?`)).toBe(true)
      const params = new URL(issue.url).searchParams
      expect(params.get("title")).toBe("Something is off")
      expect(params.get("body")).toBe(issue.body)
      expect(issue.file).toBeNull()
      expect(issue.body).toContain("No command has failed in this session.")
    }),
  )

  it.effect("leaves the STEP file out unless asked", () =>
    Effect.gen(function* () {
      const s = yield* session().make
      const without = yield* draft(s, { cmd: "diagnostics.report", what: "x" })
      expect(without.attach).toEqual([])
      expect(without.body).toContain("The part's STEP file is not included.")
      const asked = yield* draft(s, { cmd: "diagnostics.report", what: "x", include: ["step"] })
      expect(asked.body).toContain("No part is loaded, so there is no STEP file to attach.")
    }),
  )

  it.effect("writes a draft too long for a link to a file and says where", () =>
    Effect.gen(function* () {
      const long = Array.from({ length: 60 }, (_, i) => `line ${i} ${"x".repeat(200)}`).join("\n")
      const { disk, make } = session(long)
      const s = yield* make
      yield* Effect.promise(() => s.execute({ cmd: "geometry.import", path: "part.step" }, maya))
      const issue = yield* draft(s, { cmd: "diagnostics.report", what: "Long log" })
      expect(issue.file).toBe(`/Users/maya/study/${ISSUE_FILE}`)
      expect(disk.files.get(issue.file ?? "")).toBe(issue.body)
      expect(issue.url.length).toBeLessThanOrEqual(MAX_URL_LENGTH)
      expect(new URL(issue.url).searchParams.get("body")).toContain(ISSUE_FILE)
    }),
  )
})
