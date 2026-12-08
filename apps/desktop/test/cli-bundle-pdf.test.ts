import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { CLI_SCRIPT } from "@loadpath/packaging/cli-launcher"
import { tempDir } from "@loadpath/temp/testing"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"
import { CLI_BUNDLE } from "../scripts/bundles.ts"

/*
 * The `loadpath` command the app ships prints no PDF of its own: playwright-core is left out of
 * its bundle. A PDF export from it said "ReportFailed … This is a bug in Loadpath", because the
 * missing module surfaced as an unknown error. It is a missing tool, with the formats that work.
 */

const REPO = join(import.meta.dirname, "..", "..", "..")
const SCRIPT = join(REPO, "apps", "cli", "test", "fixtures", "bracket.json")

describe("the app's bundled loadpath command", () => {
  it("refuses a PDF report as a missing printer, not a bug, and names the formats that work", async () => {
    // Outside the checkout, so playwright-core is as absent as in the app's Resources/cli.
    const dir = tempDir("loadpath-cli-bundle-")
    const bundle = join(dir, "cli", CLI_SCRIPT)
    await build({ ...CLI_BUNDLE, outfile: bundle, logLevel: "silent" })
    const loadpath = (...args: string[]) => {
      const r = spawnSync(process.execPath, [bundle, ...args, "--json"], {
        cwd: REPO,
        encoding: "utf8",
        timeout: 300_000,
      })
      return { code: r.status, stdout: r.stdout, stderr: r.stderr }
    }
    const study = join(dir, "bracket.loadpath.json")
    const ran = loadpath("run", SCRIPT, "--out", study)
    expect(ran.code, ran.stdout + ran.stderr).toBe(0)

    const r = loadpath("report", study, "--out", join(dir, "bracket.pdf"))
    expect(r.code, r.stderr).not.toBe(0)
    expect(r.stdout).not.toMatch(/bug/i)
    const reply: unknown = JSON.parse(r.stdout)
    expect(reply).toMatchObject({
      ok: false,
      error: {
        code: "ToolMissing",
        fix: expect.stringMatching(/Loadpath app.*"html" or "docx"/),
      },
    })
  }, 300_000)
})
