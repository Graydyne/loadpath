import { spawn, spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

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

describe("loadpath run", () => {
  it("runs a script, saves the study and passes its assertions", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-cli-"))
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
    const doc = JSON.parse(r.stdout) as {
      ok: boolean
      steps: unknown[]
      summary: { verdict: { pass: boolean } }
      assertions: { ok: boolean }[]
    }
    expect(doc.ok).toBe(true)
    expect(doc.steps).toHaveLength(8)
    expect(doc.summary.verdict.pass).toBe(true)
    expect(doc.assertions.map((a) => a.ok)).toEqual([true, true])
    const study = JSON.parse(readFileSync(out, "utf8")) as { history: unknown[] }
    expect(study.history.length).toBeGreaterThan(5)
    const check = loadpath("check", out)
    expect(check.code).toBe(0)
    expect(check.stdout).toContain("Check: no problems.")
  })

  it("exits 3 when an assertion fails, naming the measured value", () => {
    const r = loadpath("run", SCRIPT, "--assert", "disp<=0.001mm")
    expect(r.code).toBe(3)
    expect(r.stdout).toMatch(/assert FAIL disp<=0\.001mm: 0\.0\d+ mm \(quality (green|amber|red)\)/)
    expect(r.stdout.split("\n")[8]).toMatch(/^(PASS|FAIL), quality /)
  })

  it("exits 1 at the first failing step, with the step, the error and the fix", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-cli-"))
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
    const r = loadpath("run", script)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("script step 1 (load.add) failed; later steps did not run")
    expect(r.stderr).toContain('Fix: Write a force or a mass with its unit, e.g. "500 N"')
  })

  it("puts the retry disposition in every --json error", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-cli-"))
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

  it("cancels the run on Ctrl-C and exits, saying the run was cancelled", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-cli-"))
    const script = join(dir, "slow.json")
    const steps = (JSON.parse(readFileSync(SCRIPT, "utf8")) as { cmd: string }[]).map((s) =>
      s.cmd === "mesh.set"
        ? { cmd: "mesh.set", size: "1.5 mm" }
        : s.cmd === "geometry.import"
          ? {
              ...s,
              path: join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step"),
            }
          : s,
    )
    writeFileSync(script, JSON.stringify(steps))
    const child = spawn(process.execPath, [BIN, "run", script], { stdio: "pipe" })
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
    const r = loadpath("run", SCRIPT, "--assert", "safety>=2")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('"safety" is not a metric')
    expect(r.stderr).toContain("Fix: ")
  })
})

describe("loadpath commands and help", () => {
  it("describes a command as JSON", () => {
    const r = loadpath("commands", "support.add", "--json")
    expect(r.code).toBe(0)
    expect((JSON.parse(r.stdout) as { name: string }).name).toBe("support.add")
  })

  it("suggests the closest command for a typo", () => {
    const r = loadpath("commands", "load.ad")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('did you mean "load.add"')
  })

  it("rejects an unknown subcommand with the list", () => {
    const r = loadpath("simulate")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain("use one of run, check")
  })
})
