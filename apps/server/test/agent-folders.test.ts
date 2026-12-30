import { copyFileSync, existsSync, mkdirSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import {
  type CommandName,
  HUMAN_ONLY_COMMANDS,
  type LoadpathErrorReply,
  agentFoldersLine,
  commandCatalog,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import type { SessionOptions } from "../src/session.ts"
import { claude, example, fail, maya, ok, tempDir, testSession, testWorkspace } from "./helpers.ts"

/*
 * Folder limits for agents: every path an agent's command names is checked after links and ".."
 * are resolved; a refusal says where the agent may go and changes nothing. People are never
 * limited.
 */

/** A session in a fresh study folder, with `limits` and no guarded folders unless given. */
const limited = (options: Partial<SessionOptions> = {}) => {
  const workDir = tempDir("loadpath-folders-study-")
  return { workDir, session: testSession({ workDir, guardedFolders: [], ...options }) }
}

/** A STEP part in a folder of its own. */
const partIn = (dir: string, name = "bracket.step"): string => {
  const file = join(dir, name)
  copyFileSync(example("l-bracket"), file)
  return file
}

/** The study did not move: no part, no history, nothing to undo. */
const untouched = (session: ReturnType<typeof limited>["session"]) => {
  const snap = session.snapshot()
  expect(snap.geometry.status).toBe("none")
  expect(snap.history).toEqual([])
  expect(snap.canUndo).toBe(false)
}

/** The refusal names no full path in its words; the agent's JSON has it. */
const plainRefusal = (error: LoadpathErrorReply, path: string) => {
  expect(error.code).toBe("PathOutsideStudy")
  expect(error.message).not.toContain(path)
  expect(error.fix).not.toContain(path)
  expect(error.details).toMatchObject({ path })
}

describe("writing, by default", () => {
  it("refuses a link in the study folder that points outside it", async () => {
    const { workDir, session } = limited()
    const outside = tempDir("loadpath-folders-outside-")
    symlinkSync(outside, join(workDir, "escape"))
    const error = await fail(session, { cmd: "study.save", path: "escape/s.loadpath.json" }, claude)
    plainRefusal(error, join(workDir, "escape", "s.loadpath.json"))
    expect(error.message).toContain("links to a place outside")
    expect(existsSync(join(outside, "s.loadpath.json"))).toBe(false)
  })

  it('refuses ".." that climbs out, and takes ".." that stays in', async () => {
    const { workDir, session } = limited()
    mkdirSync(join(workDir, "a"))
    const error = await fail(
      session,
      { cmd: "study.save", path: "a/../../x.loadpath.json" },
      claude,
    )
    expect(error.code).toBe("PathOutsideStudy")
    expect(error.fix).toMatch(/^Choose a path inside .+, or ask the user to allow the folder\.$/)
    await ok(session, { cmd: "study.save", path: "a/../in.loadpath.json" }, claude)
    expect(existsSync(join(workDir, "in.loadpath.json"))).toBe(true)
  })

  it("never lets an agent write or read Loadpath's own folders, even an allowed one", async () => {
    const own = tempDir("loadpath-folders-own-")
    const { session } = limited({ allowedRoots: [own], guardedFolders: [own] })
    const write = await fail(session, { cmd: "study.save", path: join(own, "p.json") }, claude)
    expect(write.message).toMatch(/holds Loadpath's own settings/)
    expect(existsSync(join(own, "p.json"))).toBe(false)
    const read = await fail(session, { cmd: "geometry.import", path: partIn(own) }, claude)
    expect(read.code).toBe("PathOutsideStudy")
    untouched(session)
    // A person may.
    await ok(session, { cmd: "study.save", path: join(own, "p.json") }, maya)
  })
})

describe("a script", () => {
  const script = { kind: "script", name: "Maya" } as const

  it("has an agent's limits in the app", async () => {
    const { session } = limited()
    const path = join(tempDir("loadpath-folders-outside-"), "s.loadpath.json")
    const error = await fail(session, { cmd: "study.save", path }, script)
    expect(error.code).toBe("PathOutsideStudy")
    expect(existsSync(path)).toBe(false)
  })

  it("has none in the command line's own process, where an agent still has", async () => {
    const { session } = limited({ scriptFiles: "any" })
    const path = join(tempDir("loadpath-folders-outside-"), "s.loadpath.json")
    await fail(session, { cmd: "study.save", path }, claude)
    await ok(session, { cmd: "study.save", path }, script)
    expect(existsSync(path)).toBe(true)
  })
})

describe("a company's write limit", () => {
  it("lets agents write only in its folders, replacing the study folder", async () => {
    const studies = tempDir("loadpath-folders-studies-")
    const { workDir, session } = limited({ agentFolders: { read: null, write: [studies] } })
    const inStudyFolder = join(workDir, "b.loadpath.json")
    const error = await fail(session, { cmd: "study.save", path: "b.loadpath.json" }, claude)
    expect(error.message).toMatch(/^Loadpath may only write inside .+, so it did not write b/)
    expect(error.details).toMatchObject({ access: "write", allowed: [studies] })
    expect(existsSync(inStudyFolder)).toBe(false)
    await ok(session, { cmd: "study.save", path: join(studies, "a.loadpath.json") }, claude)
    await ok(session, { cmd: "study.save", path: inStudyFolder }, maya)
  })

  it("is in the snapshot, said in one line", () => {
    const studies = tempDir("loadpath-folders-studies-")
    const { session } = limited({ agentFolders: { read: [studies], write: [studies] } })
    const folders = session.snapshot().agentFolders
    expect(folders).toMatchObject({ read: [studies], write: [studies], studyFolder: false })
    expect(agentFoldersLine({ ...folders, home: null })).toBe(
      `Agents may read only in ${studies} and write only in ${studies}.`,
    )
  })
})

/** A session whose agents may read only in `parts`, and a folder outside it. */
const readLimited = () => {
  const parts = tempDir("loadpath-folders-parts-")
  const elsewhere = tempDir("loadpath-folders-elsewhere-")
  return { parts, elsewhere, ...limited({ agentFolders: { read: [parts], write: null } }) }
}

describe("a company's read limit", () => {
  it("imports a part inside it", async () => {
    const { parts, session } = readLimited()
    await ok(session, { cmd: "geometry.import", path: partIn(parts) }, claude)
    expect(session.snapshot().geometry.status).toBe("loaded")
  })

  it("refuses a part outside it, a link out of it and a climb out of it, changing nothing", async () => {
    const { parts, elsewhere, session } = readLimited()
    const outside = partIn(elsewhere)
    symlinkSync(outside, join(parts, "linked.step"))
    for (const path of [outside, join(parts, "linked.step"), join(parts, "..", "x", "y.step")]) {
      const error = await fail(session, { cmd: "geometry.import", path }, claude)
      expect(error.code, path).toBe("PathOutsideStudy")
      expect(error.message).toMatch(/^Loadpath may only read files inside /)
    }
    untouched(session)
    // People are not limited.
    await ok(session, { cmd: "geometry.import", path: outside }, maya)
  })

  it("refuses a study outside it", async () => {
    const { elsewhere, session } = readLimited()
    const file = join(elsewhere, "s.loadpath.json")
    await ok(testSession({ workDir: elsewhere }), { cmd: "study.save", path: file }, maya)
    plainRefusal(await fail(session, { cmd: "study.open", path: file }, claude), file)
    untouched(session)
  })

  it("refuses a tab opened on a part outside it", async () => {
    const parts = tempDir("loadpath-folders-parts-")
    const workspace = testWorkspace({
      workDir: tempDir("loadpath-folders-study-"),
      guardedFolders: [],
      agentFolders: { read: [parts], write: null },
    })
    const outside = partIn(tempDir("loadpath-folders-elsewhere-"))
    const result = await workspace.execute({ cmd: "tab.open", path: outside }, claude)
    expect(result.ok ? null : result.error.code).toBe("PathOutsideStudy")
  })

  it("refuses to duplicate or rename a project outside the agent's folders", async () => {
    const studies = tempDir("loadpath-folders-studies-")
    const elsewhere = tempDir("loadpath-folders-elsewhere-")
    const file = join(elsewhere, "s.loadpath.json")
    await ok(testSession({ workDir: elsewhere }), { cmd: "study.save", path: file }, maya)
    const workspace = testWorkspace({
      workDir: tempDir("loadpath-folders-study-"),
      guardedFolders: [],
      agentFolders: { read: [studies], write: [studies] },
      projects: {},
    })
    for (const command of [
      { cmd: "project.duplicate", path: file },
      { cmd: "project.rename", path: file, name: "Renamed" },
    ]) {
      const result = await workspace.execute(command, claude)
      expect(result.ok ? null : result.error.code, command.cmd).toBe("PathOutsideStudy")
    }
    expect(existsSync(file)).toBe(true)
  })
})

/**
 * Every command that names a file, and how its path is checked. A new command with a path field
 * fails here until it is listed, and listed means checked by the tests above or below.
 */
const FILE_COMMANDS: { readonly [K in CommandName]?: "read" | "write" | "human" | "workspace" } = {
  "geometry.import": "read",
  "study.open": "read",
  "study.copy": "write",
  "study.save": "write",
  "report.export": "write",
  "results.export": "write",
  "standards.use": "human",
  "tab.open": "workspace",
  "project.open": "workspace",
  "project.create": "workspace",
  "project.rename": "workspace",
  "project.duplicate": "workspace",
  "project.delete": "human",
}

/** Fields that hold a file path: `path`, `step`, `file`, anything ending in Path or File. */
const FILE_FIELD = /^(path|step|file|.*Path|.*File)$/

/** Whether a JSON schema has a string field named like a file, at any depth. */
const namesAFile = (schema: unknown): boolean => {
  if (typeof schema !== "object" || schema === null) return false
  const properties = Reflect.get(schema, "properties")
  if (typeof properties === "object" && properties !== null) {
    for (const [key, value] of Object.entries(properties)) {
      if (FILE_FIELD.test(key) && JSON.stringify(value).includes('"string"')) return true
    }
  }
  return Object.values(schema).some((v) => namesAFile(v))
}

/** results.list's `path` is a line through the part, not a file. */
const NOT_FILES = new Set<CommandName>(["results.list"])

describe("every command that names a file", () => {
  it("is listed with how its path is checked", () => {
    const named = commandCatalog
      .filter((c) => !NOT_FILES.has(c.name) && namesAFile(c.jsonSchema))
      .map((c) => c.name)
      .toSorted()
    expect(named).toEqual(Object.keys(FILE_COMMANDS).toSorted())
    for (const [cmd, how] of Object.entries(FILE_COMMANDS))
      if (how === "human") expect(HUMAN_ONLY_COMMANDS, cmd).toContain(cmd)
  })

  it("refuses an agent's file outside its folders, before anything else", async () => {
    const elsewhere = tempDir("loadpath-folders-elsewhere-")
    const studies = tempDir("loadpath-folders-studies-")
    const { session } = limited({ agentFolders: { read: [studies], write: [studies] } })
    const at = (name: string) => join(elsewhere, name)
    const commands: { readonly [K in CommandName]?: unknown } = {
      "geometry.import": { cmd: "geometry.import", path: partIn(elsewhere) },
      "study.open": { cmd: "study.open", path: at("s.loadpath.json") },
      "study.copy": { cmd: "study.copy", path: at("c.loadpath.json") },
      "study.save": { cmd: "study.save", path: at("s.loadpath.json") },
      "report.export": { cmd: "report.export", path: at("r.html") },
      "results.export": { cmd: "results.export", format: "vtu", path: at("r.vtu") },
    }
    const checked = commandCatalog.filter((c) => {
      const how = FILE_COMMANDS[c.name]
      return how === "read" || how === "write"
    })
    for (const { name } of checked) {
      const command = commands[name]
      expect(command, `${name} needs an example here`).toBeDefined()
      const error = await fail(session, command, claude)
      expect(error.code, name).toBe("PathOutsideStudy")
    }
    const standards = await fail(session, { cmd: "standards.use", path: at("s.json") }, claude)
    expect(standards.message).toBe("Only a person can choose which company standards apply.")
    untouched(session)
  })
})
