import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

/*
 * `loadpath run --assert` checks the study the script ends with, and `--out` saves that same
 * study. A change after the script's study.run makes the earlier result stale: the assertions
 * must not pass on it while the saved file describes something else.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const SCRIPT = join(import.meta.dirname, "fixtures", "bracket.json")
const STEP = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")

const readSteps = Schema.decodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
)
const readReply = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      summary: Schema.Struct({
        appliedTotal: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
      }),
    }),
  ),
)

describe("loadpath run --assert after a change that follows study.run", () => {
  it("asserts on the final study, the one --out saves", () => {
    const dir = tempDir("loadpath-cli-")
    const script = join(dir, "changed.json")
    const steps = readSteps(readFileSync(SCRIPT, "utf8")).map((s) =>
      s["cmd"] === "geometry.import" ? { ...s, path: STEP } : s,
    )
    // The run sees 500 N; the study then carries 5000 N.
    steps.push({ cmd: "item.update", id: "load-1", patch: { value: "5000 N" } })
    writeFileSync(script, JSON.stringify(steps))
    const out = join(dir, "changed.loadpath.json")
    const r = spawnSync(
      process.execPath,
      [BIN, "run", script, "--out", out, "--assert", "quality!=red", "--json"],
      { encoding: "utf8", timeout: 300_000 },
    )
    const doc = readReply(r.stdout)
    expect(readFileSync(out, "utf8")).toContain("5000 N")
    // The asserted summary is of the saved study: 5000 N applied, not the stale 500 N.
    expect(Math.round(Math.abs(doc.summary.appliedTotal[2]))).toBe(5000)
  }, 300_000)
})
