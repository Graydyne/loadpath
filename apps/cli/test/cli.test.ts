import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { OWNER_FILE } from "@loadpath/temp"
import { AuthorSchema } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { outputMode } from "../src/cli.ts"
import { clipArg, deformedArg, rangeArg } from "../src/commands/render.ts"

/*
 * The CLI as CI runs it (scenario 4): a script end to end, assertions deciding the exit code,
 * --json for machines, and plain-language errors with a fix.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const SCRIPT = join(import.meta.dirname, "fixtures", "bracket.json")

const loadpath = (...args: string[]) => {
  const result = spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", timeout: 300_000 })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** JSON text read for the part of its shape a test checks. */
const readJson = <T>(schema: Schema.Decoder<T>, text: string): T =>
  Schema.decodeSync(Schema.fromJsonString(schema))(text)

const Steps = Schema.Struct({ steps: Schema.Array(Schema.Struct({ result: Schema.String })) })
const Named = Schema.Struct({ name: Schema.String })
const ScriptSteps = Schema.Array(Schema.Record(Schema.String, Schema.Unknown))

const sessions = (tmp: string) => readdirSync(tmp).filter((n) => n.startsWith("loadpath-session-"))

/** Run `loadpath run SCRIPT` with `tmp` as its temp folder. */
const runIn = (tmp: string) =>
  spawnSync(process.execPath, [BIN, "run", SCRIPT, "--json"], {
    encoding: "utf8",
    timeout: 300_000,
    env: { ...process.env, TMPDIR: tmp },
  })

describe("the scratch folder of a CLI command's session", () => {
  it("is gone when the command ends", () => {
    const tmp = tempDir("loadpath-cli-tmp-")
    expect(runIn(tmp).status).toBe(0)
    expect(sessions(tmp)).toEqual([])
  })

  it("clears what crashed sessions left at start, and never a live session's folder", () => {
    const tmp = tempDir("loadpath-cli-tmp-")
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"])
    for (const [name, pid] of [
      ["loadpath-session-crashed", Number(dead.stdout.toString())],
      ["loadpath-session-running", process.pid],
    ] as const) {
      mkdirSync(join(tmp, name))
      writeFileSync(join(tmp, name, OWNER_FILE), `${pid}\n`)
    }
    expect(runIn(tmp).status).toBe(0)
    expect(sessions(tmp)).toEqual(["loadpath-session-running"])
  })
})

describe("loadpath run", () => {
  it("runs a script, saves the study and passes its assertions", () => {
    const dir = tempDir("loadpath-cli-")
    const out = join(dir, "bracket.loadpath.json")
    const r = loadpath(
      "run",
      SCRIPT,
      "--out",
      out,
      "--assert",
      "sf>=2",
      "--assert",
      "quality!=red",
      "--json",
    )
    expect(r.stderr).toContain("loadpath: solving")
    expect(r.code).toBe(0)
    const doc = readJson(
      Schema.Struct({
        ok: Schema.Boolean,
        steps: Schema.Array(Schema.Unknown),
        summary: Schema.Struct({ verdict: Schema.Struct({ pass: Schema.Boolean }) }),
        assertions: Schema.Array(Schema.Struct({ ok: Schema.Boolean })),
      }),
      r.stdout,
    )
    expect(doc.ok).toBe(true)
    expect(doc.steps).toHaveLength(8)
    expect(doc.summary.verdict.pass).toBe(true)
    expect(doc.assertions.map((a) => a.ok)).toEqual([true, true])
    const study = readJson(
      Schema.Struct({ history: Schema.Array(Schema.Unknown) }),
      readFileSync(out, "utf8"),
    )
    expect(study.history.length).toBeGreaterThan(5)
    const check = loadpath("check", out, "--human")
    expect(check.code).toBe(0)
    expect(check.stdout).toContain("Check: no problems.")
  })

  it("exits 3 when an assertion fails, naming the measured value", () => {
    const r = loadpath("run", SCRIPT, "--assert", "disp<=0.001mm", "--human")
    expect(r.code).toBe(3)
    expect(r.stdout).toMatch(/assert FAIL disp<=0\.001mm: 0\.0\d+ mm \(quality (green|amber|red)\)/)
    // The run's verdict comes right after its step line.
    const lines = r.stdout.split("\n")
    expect(lines[lines.findIndex((l) => l.startsWith("[7] study.run")) + 1]).toMatch(
      /^(PASS|FAIL), quality /,
    )
  })

  it("exits 1 at the first failing step, with the step, the error and the fix", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "bad.json")
    writeFileSync(
      script,
      JSON.stringify([
        {
          cmd: "geometry.import",
          path: join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step"),
        },
        { cmd: "load.add", kind: "force", target: "face.top", value: "500", direction: "-Z" },
        { cmd: "study.run" },
      ]),
    )
    const r = loadpath("run", script, "--human")
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("script step 1 (load.add) failed; later steps did not run")
    expect(r.stderr).toContain('Fix: Write a force or a mass with its unit, e.g. "500 N"')
  })

  it("puts the retry disposition in every --json error", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "bad.json")
    writeFileSync(
      script,
      JSON.stringify([{ cmd: "load.add", kind: "force", target: "face.top", value: "500 N" }]),
    )
    const failed = loadpath("run", script, "--json")
    expect(failed.code).toBe(1)
    expect(JSON.parse(failed.stdout)).toMatchObject({
      ok: false,
      failed: { error: { code: "InvalidCommand", retry: "never" } },
    })
    const usage = loadpath("run", SCRIPT, "--assert", "safety>=2", "--json")
    expect(usage.code).toBe(2)
    expect(JSON.parse(usage.stdout)).toMatchObject({ ok: false, error: { retry: "after-fix" } })
  })

  it("names a step whose cmd is not text as it was written, never [object Object]", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "bad.json")
    writeFileSync(script, JSON.stringify([{ cmd: { name: "load.add" } }]))
    const r = loadpath("run", script, "--human")
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('script step 0 ({"name":"load.add"}) failed')
    expect(r.stderr).not.toContain("[object Object]")
  })

  it("cancels the run on Ctrl-C and exits, saying the run was cancelled", async () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "slow.json")
    const steps = readJson(ScriptSteps, readFileSync(SCRIPT, "utf8")).map((s) =>
      s["cmd"] === "mesh.set"
        ? { cmd: "mesh.set", size: "1.5 mm" }
        : s["cmd"] === "geometry.import"
          ? {
              ...s,
              path: join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step"),
            }
          : s,
    )
    writeFileSync(script, JSON.stringify(steps))
    const child = spawn(process.execPath, [BIN, "run", script, "--human"], { stdio: "pipe" })
    let stderr = ""
    let interrupted = false
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
      if (!interrupted && stderr.includes("loadpath: solving")) {
        interrupted = true
        child.kill("SIGINT")
      }
    })
    const code = await new Promise<number | null>((done) => child.on("exit", done))
    expect(stderr).toContain("loadpath: cancelling the run")
    expect(stderr).toContain("RunCancelled")
    expect(code).toBe(1)
  }, 300_000)

  it("exits 2 on a malformed assertion before running anything", () => {
    const r = loadpath("run", SCRIPT, "--assert", "safety>=2", "--human")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('"safety" is not a metric')
    expect(r.stderr).toContain("Fix: ")
  })
})

describe("loadpath commands and help", () => {
  it("describes a command as JSON", () => {
    const r = loadpath("commands", "support.add", "--json")
    expect(r.code).toBe(0)
    expect(readJson(Named, r.stdout).name).toBe("support.add")
  })

  it("suggests the closest command for a typo", () => {
    const r = loadpath("commands", "load.ad", "--human")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('did you mean "load.add"')
  })

  it("prints the app's version", () => {
    const r = loadpath("--version")
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(/^\d+\.\d+\.\d+\S*\n$/)
  })

  it("rejects an unknown subcommand with the list", () => {
    const r = loadpath("simulate", "--human")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain("Use one of run, check")
  })
})

const mode = (json: boolean, human: boolean, tty: boolean) =>
  Result.getOrNull(outputMode({ json, human }, tty))

// Agents run the CLI with stdout captured; they should not have to know to ask for JSON.
describe("output mode", () => {
  it("prints JSON when stdout is not a terminal, text with --human", () => {
    const piped = loadpath("commands", "support.add")
    expect(readJson(Named, piped.stdout).name).toBe("support.add")
    const human = loadpath("commands", "support.add", "--human")
    expect(human.stdout).toMatch(/^support\.add \(setup, recorded in history\)/)
  })

  it("reports usage errors as the closed error reply in JSON mode", () => {
    const r = loadpath("simulate")
    expect(r.code).toBe(2)
    expect(JSON.parse(r.stdout)).toMatchObject({
      ok: false,
      error: { code: "Usage", retry: "after-fix" },
    })
    const typo = loadpath("commands", "load.ad")
    expect(JSON.parse(typo.stdout)).toMatchObject({ error: { code: "UnknownCommand" } })
  })

  it("refuses a report format it cannot write before opening the study", () => {
    const r = loadpath("report", "missing.loadpath.json", "--out", "r.odt", "--format", "odt")
    expect(r.code).toBe(2)
    const reply = readJson(
      Schema.Struct({ error: Schema.Struct({ code: Schema.String, message: Schema.String }) }),
      r.stdout,
    )
    expect(reply.error.code).toBe("Usage")
    expect(reply.error.message).toContain("html, pdf, docx")
  })

  it("refuses --json together with --human", () => {
    const r = loadpath("commands", "--json", "--human")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain("--json and --human contradict each other")
  })

  it("picks the mode from the flags, else from whether stdout is a terminal", () => {
    expect(mode(false, false, true)).toBe("human")
    expect(mode(false, false, false)).toBe("json")
    expect(mode(true, false, true)).toBe("json")
    expect(mode(false, true, false)).toBe("human")
    expect(Result.isFailure(outputMode({ json: true, human: true }, true))).toBe(true)
  })
})

// An author's name is data: "A (b): c" once lost "c" from every change line, because the line
// was made by stripping "Name (kind): " back off the history sentence.
describe("author names", () => {
  it("keep the whole change in the step line", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "s.json")
    writeFileSync(script, JSON.stringify([{ cmd: "material.assign", material: "al-6061-t6" }]))
    const r = loadpath("run", script, "--author", "A (b): c", "--human")
    expect(r.stdout).toMatch(/\] material\.assign: Set material Aluminium 6061-T6$/m)
  })
})

// Study files are shared: a change made from the command line once read "set by" the OS account
// name, a personal name and wrong when an agent ran the command.
describe("who the command line credits", () => {
  const History = Schema.Struct({
    history: Schema.Array(Schema.Struct({ author: AuthorSchema })),
  })
  const Checked = Schema.Struct({ problems: Schema.Array(Schema.Unknown) })
  const env = { ...process.env, USER: "private-account", LOGNAME: "private-account" }

  it("is a script, whatever name --author gives, saved wherever --out says", () => {
    const script = join(tempDir("loadpath-cli-"), "s.json")
    const out = join(tempDir("loadpath-out-"), "s.loadpath.json")
    writeFileSync(script, JSON.stringify([{ cmd: "material.assign", material: "al-6061-t6" }]))
    const run = loadpath("run", script, "--out", out, "--author", "Maya", "--json")
    expect(run.code, run.stderr).toBe(0)
    const { history } = readJson(History, readFileSync(out, "utf8"))
    expect(history.map((h) => h.author)).toEqual([{ kind: "script", name: "Maya" }])
  })

  it("is the command line, never the OS account, and an old file credited to one still opens", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "s.json")
    const out = join(dir, "s.loadpath.json")
    writeFileSync(script, JSON.stringify([{ cmd: "material.assign", material: "al-6061-t6" }]))
    const run = spawnSync(process.execPath, [BIN, "run", script, "--out", out, "--json"], {
      encoding: "utf8",
      timeout: 300_000,
      env,
    })
    expect(run.status, run.stderr).toBe(0)
    const saved = readFileSync(out, "utf8")
    expect(readJson(History, saved).history.map((h) => h.author)).toEqual([
      { kind: "script", name: "command line" },
    ])
    expect(saved).not.toContain("private-account")

    writeFileSync(out, saved.replaceAll('"command line"', '"private-account"'))
    const check = spawnSync(process.execPath, [BIN, "check", out, "--json"], {
      encoding: "utf8",
      timeout: 300_000,
      env,
    })
    // It opened: the check answered with its problems (no geometry yet), not a refusal to open.
    expect(readJson(Checked, check.stdout).problems.length, check.stderr).toBeGreaterThan(0)
  })
})

describe("loadpath run, for an agent with only the CLI", () => {
  // The import said only "Imported geometry <path>" and geometry.query said "done", so a script
  // could not find a face's name (PROBLEMS.md P5). Steps answer as the MCP tools do.
  it("prints what the import found and what a query matched", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "look.json")
    writeFileSync(
      script,
      JSON.stringify([
        {
          cmd: "geometry.import",
          path: join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step"),
        },
        { cmd: "geometry.query", target: { query: { kind: "hole" } } },
        { cmd: "geometry.query" },
      ]),
    )
    const r = loadpath("run", script, "--json")
    expect(r.code, r.stderr).toBe(0)
    const { steps } = readJson(Steps, r.stdout)
    const [imported, holes, all] = steps.map((s) => s.result)
    expect(imported).toMatch(/1 body, \d+ faces/)
    expect(imported).toContain("hole1")
    expect(holes).toContain("hole1")
    expect(holes).not.toBe("done")
    expect(all).toContain("face.top")
  })

  it("finds a material by family and strength, then assigns it by the id it printed", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "pick.json")
    writeFileSync(
      script,
      JSON.stringify([
        { cmd: "material.search", family: "Titanium", yield: ">= 800 MPa" },
        {
          cmd: "geometry.import",
          path: join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step"),
        },
        { cmd: "material.assign", material: "ti-6al-4v" },
      ]),
    )
    const r = loadpath("run", script, "--json")
    expect(r.code, r.stderr).toBe(0)
    const [found] = readJson(Steps, r.stdout).steps.map((s) => s.result)
    expect(found).toMatch(/^\d+ of \d+ library materials match:/)
    expect(found).toContain("- ti-6al-4v: ")
    expect(found).not.toContain("ti-cp-grade-2")
  })
})

describe("loadpath render", () => {
  // Every PNG was dark: the renderer could draw light, but no option reached it (PROBLEMS.md P4).
  it("draws on a light background with --theme light", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "part.json")
    const study = join(dir, "part.loadpath.json")
    writeFileSync(
      script,
      JSON.stringify([
        {
          cmd: "geometry.import",
          path: join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step"),
        },
      ]),
    )
    expect(loadpath("run", script, "--out", study, "--json").code).toBe(0)
    const corner = (theme: string) => {
      const png = join(dir, `${theme}.png`)
      const r = loadpath(
        "render",
        study,
        "--field",
        "setup",
        "--out",
        png,
        "--theme",
        theme,
        "--json",
      )
      expect(r.code, r.stdout + r.stderr).toBe(0)
      return readFileSync(png)
    }
    // A light picture compresses to different bytes than a dark one; the background decides it.
    expect(corner("light").equals(corner("dark"))).toBe(false)
    const bad = loadpath(
      "render",
      study,
      "--field",
      "setup",
      "--out",
      join(dir, "x.png"),
      "--theme",
      "sepia",
      "--json",
    )
    expect(bad.code).not.toBe(0)
  })
})

describe("loadpath render --clip", () => {
  it("takes an axis, an axis at a coordinate, or a section as JSON", () => {
    expect(clipArg("+Z")).toEqual({ normal: "+Z" })
    expect(clipArg("-x@12.5")).toEqual({ normal: "-X", at: 12.5 })
    expect(clipArg('{"through": "weakest", "normal": "+Y"}')).toEqual({
      through: "weakest",
      normal: "+Y",
    })
    expect(clipArg("sideways")).toBeNull()
    expect(clipArg("[0, 0, 1]")).toBeNull()
  })

  it("refuses a section it cannot read before opening the study", () => {
    const r = loadpath(
      "render",
      "nowhere.loadpath.json",
      "--field",
      "vonMises",
      "--out",
      "x.png",
      "--clip",
      "sideways",
      "--json",
    )
    expect(r.code).not.toBe(0)
    expect(r.stdout).toContain("is not a section")
  })
})

// A script names holes the way people read them and with the handle it targets them by: "the
// left hole in the base (hole1)". Same rule as the MCP server (packages/text withHandles).
describe("loadpath render plot options", () => {
  it('reads --deformed as "auto" or a factor', () => {
    expect(deformedArg("auto")).toBe("auto")
    expect(deformedArg("1")).toBe(1)
    expect(deformedArg("x")).toBeNull()
  })

  it('reads --range as "auto", "limit" or min:max with either end left open', () => {
    expect(rangeArg("auto")).toBe("auto")
    expect(rangeArg("limit")).toBe("limit")
    expect(rangeArg("0:200")).toEqual({ min: 0, max: 200 })
    expect(rangeArg(":200")).toEqual({ max: 200 })
    expect(rangeArg("-50:")).toEqual({ min: -50 })
    expect(rangeArg("lots")).toBeNull()
    expect(rangeArg(":")).toBeNull()
  })
})

describe("feature handles in CLI text", () => {
  it("follow a hole's words with its handle", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "focus.json")
    const part = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")
    writeFileSync(
      script,
      JSON.stringify([
        { cmd: "geometry.import", path: part },
        { cmd: "view.focus", target: "hole1" },
        { cmd: "selection.set", target: "hole3" },
      ]),
    )
    const r = loadpath("run", script, "--human")
    expect(r.code).toBe(0)
    expect(r.stdout).toContain("The spot is the left hole in the base (hole1) ")
    expect(r.stdout).toContain("The target is the right hole in the base (hole3) (1 face).")
  })
})

describe("loadpath report-issue", () => {
  it("runs the study, drafts an issue to file by hand and sends nothing", () => {
    const home = tempDir("loadpath-home-")
    const study = join(home, "bracket.loadpath.json")
    const script = join(home, "s.json")
    writeFileSync(script, JSON.stringify([{ cmd: "mesh.set", size: "coarse" }]))
    expect(loadpath("run", script, "--out", study, "--human").code).toBe(0)
    const r = spawnSync(
      process.execPath,
      [BIN, "report-issue", study, "--what", `Run fails in ${home}/bracket`, "--json"],
      { encoding: "utf8", timeout: 300_000, env: { ...process.env, HOME: home } },
    )
    expect(r.status).toBe(0)
    const { draft } = readJson(
      Schema.Struct({
        draft: Schema.Struct({
          title: Schema.String,
          body: Schema.String,
          url: Schema.String,
          attach: Schema.Array(Schema.String),
        }),
      }),
      r.stdout,
    )
    expect(draft.title).toBe("Run fails in ~/bracket")
    expect(draft.url.startsWith("https://github.com/Graydyne/loadpath/issues/new?")).toBe(true)
    expect(draft.body).toContain('{"cmd":"study.run"}')
    expect(draft.body).toContain("Error `CheckFailed`")
    expect(draft.body).toContain("The part's STEP file is not included.")
    expect(`${draft.title}${draft.body}${draft.url}`).not.toContain(home)
    expect(draft.attach).toEqual([])
  })

  it("refuses to include anything but the STEP file", () => {
    const r = loadpath("report-issue", "x.loadpath.json", "--include", "logs", "--json")
    expect(r.code).toBe(2)
    expect(r.stdout).toContain("--include takes step")
  })
})
