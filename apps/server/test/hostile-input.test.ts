import { copyFileSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  type CommandName,
  type CommandResult,
  type StudySnapshot,
  accessOf,
  decodeCommand,
} from "@loadpath/contracts"
import {
  type HostileCase,
  PATH_PLACEHOLDERS,
  hostileCases,
  replyProblems,
} from "@loadpath/contracts/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { claude, example, ok, tempDir, testWorkspace } from "./helpers.ts"

/*
 * The hostile-input sweep through the session, the way the app's and agents' servers reach it
 * (a workspace of study tabs): every catalog command's examples with each field replaced by each
 * hostile value (`@loadpath/contracts/testing`), sent by an agent. Each must answer, or be refused
 * with a typed, plain-words error, within a few seconds; none may throw. A refused command leaves
 * the study, its history, undo and the study folder exactly as they were. The study has a part,
 * a material and a support but no load, so nothing solves: results commands are refused for want
 * of results, and a run for want of a load.
 */

/** How long one command may take before the sweep calls it a hang. */
const CALL_MS = 20_000

const within = async (run: Promise<CommandResult>): Promise<CommandResult | "hang"> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const hang = new Promise<"hang">((resolve) => {
    timer = setTimeout(() => resolve("hang"), CALL_MS)
  })
  try {
    return await Promise.race([run, hang])
  } finally {
    clearTimeout(timer)
  }
}

/** The study folder's files and their sizes, the recovery and scratch folders aside. */
const filesIn = (dir: string, prefix = ""): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = `${prefix}${entry.name}`
    if (entry.isSymbolicLink()) return [`${name} -> link`]
    if (entry.isDirectory()) return [`${name}/`, ...filesIn(join(dir, entry.name), `${name}/`)]
    return [`${name} ${statSync(join(dir, entry.name)).size}`]
  })

/** What a refused command must leave as it was: the snapshot, minus what only counts time. */
const stateOf = (snapshot: StudySnapshot) => {
  const { session: _session, version: _version, agents: _agents, ...study } = snapshot
  return JSON.stringify(study)
}

/** The placeholders of `PATH_PLACEHOLDERS` swapped for a real link out and a real folder. */
const placed = (value: unknown, depth = 0): unknown => {
  if (value === PATH_PLACEHOLDERS.symlink) return "link-out.step"
  if (value === PATH_PLACEHOLDERS.directory) return "folder.step"
  if (depth > 8 || typeof value !== "object" || value === null) return value
  if (Array.isArray(value)) return value.length > 8 ? value : value.map((x) => placed(x, depth + 1))
  if (Object.keys(value).length > 16) return value
  return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, placed(x, depth + 1)]))
}

/** The study still has the part, material and support the sweep's commands refer to. */
const stillSetUp = (snapshot: StudySnapshot): boolean =>
  snapshot.geometry.status === "loaded" &&
  snapshot.items.some((i) => i.kind === "support") &&
  snapshot.material !== null &&
  snapshot.run.state === "idle" &&
  !snapshot.items.some((i) => i.kind === "load")

const SETUP = [
  {
    cmd: "selection.name",
    name: "holes.mount",
    target: { query: { kind: "hole", normal: "+Z" } },
  },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  { cmd: "mesh.set", size: "8 mm" },
]

/** A study folder with the part, a saved study, a folder named like a part and a link out. */
const studyFolder = () => {
  const workDir = tempDir("loadpath-hostile-")
  copyFileSync(example("l-bracket"), join(workDir, "bracket.step"))
  mkdirSync(join(workDir, "folder.step"))
  const outside = tempDir("loadpath-hostile-outside-")
  writeFileSync(join(outside, "secret.step"), "not a part\n")
  symlinkSync(join(outside, "secret.step"), join(workDir, "link-out.step"))
  return workDir
}

/**
 * The sweep's cases for the session: every payload decodeCommand accepts (those reach the
 * handlers), and of those it refuses (the contracts sweep holds their words) the whole-payload
 * ones and one example's worth of each command, to show the session refuses them the same way.
 */
const sessionCases = (): readonly HostileCase[] => {
  const seen = new Set<CommandName | null>()
  return hostileCases().filter((c) => {
    if (Result.isSuccess(decodeCommand(placed(c.payload)))) return true
    if (c.command === null) return true
    if (seen.has(c.command) && !c.label.includes("example 1:")) return false
    seen.add(c.command)
    return c.label.includes("example 1:")
  })
}

describe("hostile input through the session", () => {
  it("answers or refuses every payload in plain words, and a refusal changes nothing", async () => {
    const workDir = studyFolder()
    const fresh = async () => {
      const workspace = testWorkspace({ workDir })
      await ok(workspace.shown(), { cmd: "geometry.import", path: "bracket.step" })
      for (const command of SETUP) await ok(workspace.shown(), command)
      return workspace
    }
    let workspace = await fresh()
    let before = stateOf(workspace.shown().snapshot())
    let files = filesIn(workDir)
    const found: string[] = []
    const cases = sessionCases()
    let rebuilt = 0
    for (const c of cases) {
      const payload = placed(c.payload)
      let reply: CommandResult | "hang"
      try {
        reply = await within(workspace.execute(payload, claude))
      } catch (error) {
        found.push(`${c.label}: threw ${String(error).slice(0, 160)}`)
        workspace = await fresh()
        before = stateOf(workspace.shown().snapshot())
        continue
      }
      if (reply === "hang") {
        found.push(`${c.label}: no answer within ${CALL_MS / 1000} s`)
        continue
      }
      if (!reply.ok) {
        for (const p of replyProblems(reply.error, payload)) found.push(`${c.label}: ${p}`)
        if (stateOf(workspace.shown().snapshot()) !== before)
          found.push(`${c.label}: refused (${reply.error.code}) but the study changed`)
        if (filesIn(workDir).join("\n") !== files.join("\n"))
          found.push(`${c.label}: refused (${reply.error.code}) but the study folder changed`)
        continue
      }
      // An answer may change the study: undo a change, and go on from what is left if it still
      // has its part and setup; start again from the same study if not (study.new, a new part).
      if (stateOf(workspace.shown().snapshot()) !== before) {
        const access = c.command === null ? null : accessOf(c.command)
        if (access === "setup") await workspace.execute({ cmd: "history.undo" }, claude)
        if (!stillSetUp(workspace.shown().snapshot())) {
          rebuilt++
          workspace = await fresh()
        }
        before = stateOf(workspace.shown().snapshot())
      }
      files = filesIn(workDir)
    }
    expect(found).toEqual([])
    expect(cases.length).toBeGreaterThan(1000)
    // Each rebuild imports the part again: few hostile payloads should be accepted as a new study.
    expect(rebuilt).toBeLessThan(60)
  }, 600_000)
})

describe("a write that fails", () => {
  it("leaves no temporary file beside the path it could not write", async () => {
    const workDir = tempDir("loadpath-hostile-")
    mkdirSync(join(workDir, "taken.loadpath.json"))
    const workspace = testWorkspace({ workDir })
    const reply = await workspace.execute(
      { cmd: "study.save", path: "taken.loadpath.json" },
      claude,
    )
    expect(reply.ok ? "saved" : reply.error.code).toBe("WriteFailed")
    expect(readdirSync(workDir)).toEqual(["taken.loadpath.json"])
  })
})

describe("a study copied by a person to a folder's path", () => {
  it("is refused in words, not thrown", async () => {
    const workspace = testWorkspace({ workDir: tempDir("loadpath-hostile-") })
    const reply = await workspace.execute(
      { cmd: "study.copy", path: "/", analysis: { type: "modal" } },
      { kind: "human", name: "Maya" },
    )
    expect(reply.ok ? "copied" : reply.error.code).toBe("InvalidCommand")
  })
})
