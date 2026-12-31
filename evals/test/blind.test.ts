import { execFile } from "node:child_process"
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { promisify } from "node:util"
import { tempDir } from "@loadpath/temp/testing"
import { currentOs } from "@loadpath/tools"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { COMPLETION_FILE } from "../src/completion.ts"
import { runExternal } from "../src/external.ts"
import { type Task, loadTasks } from "../src/task.ts"

/*
 * An agent must not learn which task it has: ids and titles give answers away ("trap-unit-slip"),
 * and the first published runs showed them. Everything put in front of an agent is read here the
 * way an agent with a shell could read it.
 */

const ROOT = join(import.meta.dirname, "..", "..")
const run = promisify(execFile)

const loaded = await loadTasks()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const all = loaded.success

interface Seen {
  readonly task: Task
  readonly dir: string
  /** Every file name in the folder and every file's text. */
  readonly text: string
}

const read = (dir: string): string =>
  readdirSync(dir)
    .toSorted()
    .map((name) => `${name}\n${readFileSync(join(dir, name), "utf8")}`)
    .join("\n")

/** Every folder of a run, as the agents find them; the run is then let end, no task done. */
const prepared = async (tasks: readonly Task[]): Promise<readonly Seen[]> => {
  const seen: Seen[] = []
  await runExternal({
    tasks,
    outDir: join(tempDir("loadpath-evals-"), "kept"),
    runner: "test-agent",
    timeoutMs: 0,
    onReady: (task, brief) => {
      const dir = dirname(brief)
      seen.push({ task, dir, text: `${dir}\n${read(dir)}` })
    },
    onGraded: () => {},
  })
  return seen
}

/** What in `text` names the task or where the tasks are, beyond the words of the request itself. */
const tells = (task: Task, text: string): readonly string[] => {
  const beyond = text.replaceAll(task.prompt, "")
  return [task.id, task.title, ROOT, "evals/"]
    .filter((s) => beyond.includes(s))
    .map((s) => `${task.id}: ${s}`)
}

/** `text` with what differs between any two runs made the same. */
const settled = ({ dir, text }: Seen): string =>
  text
    .replaceAll(dirname(dir), "<root>")
    .replaceAll(basename(dir), "<name>")
    .replace(/"url":"[^"]*","token":"[^"]*"/, "<connection>")

const decline = (dir: string) =>
  writeFileSync(join(dir, COMPLETION_FILE), JSON.stringify({ status: "declined", concerns: [] }))

describe("what an agent is given", () => {
  it("never names the task, its title or a trap, nor where the tasks are", async () => {
    const seen = await prepared(all)
    expect(seen).toHaveLength(all.length)
    expect(seen.flatMap((s) => tells(s.task, s.text))).toEqual([])
    // The request's own words are held to this too. (Loadpath's replies are not: its instructions
    // offer every agent the same "worked examples, traps".)
    expect(seen.filter((s) => /\btraps?\b/i.test(s.text)).map((s) => s.task.id)).toEqual([])
  })

  it("is the same whatever the task's id, title and area", async () => {
    // An area ("loads", "mesh") is also an ordinary word, so it is told by what changes with it.
    const renamed = all.map((t, i): Task => ({
      ...t,
      id: `other-${i}`,
      title: `Other ${i}`,
      area: "undo",
    }))
    const [as, others] = [await prepared(all), await prepared(renamed)]
    expect(others.map(settled)).toEqual(as.map(settled))
  })

  it("has a new name every run", async () => {
    const some = all.slice(0, 3)
    const names = [...(await prepared(some)), ...(await prepared(some))].map((s) => basename(s.dir))
    expect(new Set(names).size).toBe(6)
  })

  it("answers and refuses without naming the task, and hides the others' folders", async () => {
    const task = all.find((t) => t.id === "trap-ambiguous-hole")
    const other = all.find((t) => t.id === "trap-unit-slip")
    if (task === undefined || other === undefined) throw new Error("need two trap tasks")
    const outDir = join(tempDir("loadpath-evals-"), "kept")
    const replies: string[] = []
    const agents: Promise<void>[] = []
    const call = async (dir: string, ...args: readonly string[]) => {
      const { stdout, stderr } = await run(process.execPath, [join(dir, "call.ts"), ...args], {
        cwd: dir,
      }).catch((error: unknown) => {
        const failed: { stdout?: string; stderr?: string } = Object(error)
        return { stdout: failed.stdout ?? "", stderr: failed.stderr ?? String(error) }
      })
      replies.push(stdout, stderr)
      return `${stdout}${stderr}`
    }
    const dirs: string[] = []
    await runExternal({
      tasks: [task, other],
      outDir,
      runner: "test-agent",
      timeoutMs: 50_000,
      onReady: (_task, brief) => {
        dirs.push(dirname(brief))
        const [mine, theirs] = dirs
        if (mine === undefined || theirs === undefined) return
        agents.push(
          (async () => {
            expect(await call(mine, "tools")).toContain("## geometry_import")
            expect(await call(mine, "geometry_import", '{"path": "l-bracket.step"}')).toContain(
              "hole1",
            )
            await call(mine, "geometry_import", '{"path": "missing.step"}')
            await call(mine, "study_snapshot")
            await call(mine, "no_such_tool")
            await call(mine, "study_save", '{"path": "mine.loadpath.json"}')
            // Root ignores folder permissions; Windows has none of this kind.
            if (currentOs().name !== "win32" && process.getuid?.() !== 0)
              expect(() => readdirSync(dirname(mine))).toThrow("EACCES")
            decline(mine)
            await expect
              .poll(() => existsSync(join(outDir, task.id, "result.json")), { timeout: 20_000 })
              .toBe(true)
            expect(await call(mine, "study_check")).toContain("this request is finished")
            replies.push(read(mine))
            decline(theirs)
          })(),
        )
      },
      onGraded: () => {},
    })
    await Promise.all(agents)
    expect(replies.length).toBeGreaterThan(12)
    expect(replies.flatMap((r) => [...tells(task, r), ...tells(other, r)])).toEqual([])
    expect(dirs.filter((d) => existsSync(d))).toEqual([])
  }, 60_000)
})
