import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type RunAnswered, type StaticSummary, summaryRunChange } from "@loadpath/contracts"
import { checkoutOf } from "@loadpath/tools"
import { describe, expect, it } from "vitest"
import { LOADPATH_VERSION } from "../src/version.ts"
import { createSession } from "../src/index.ts"
import { example, maya, ok, tempDir, testSession } from "./helpers.ts"

/*
 * WB-toolchain: every run carries the tools behind its numbers, and a rerun on another toolchain
 * (here the other linear solver, after the study was saved and opened again) says what changed
 * and how far the trusted peak moved.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")
/** Two builds of the same CalculiX: the PaStiX build, and conda-forge's, which has SPOOLES only. */
const PASTIX_CCX = join(checkoutOf(ROOT).tools, "ccx-pastix", "bin", "ccx")
const SPOOLES_CCX = join(checkoutOf(ROOT).tools, "env", "bin", "ccx")

const setUp = async (session: ReturnType<typeof createSession>) => {
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "mesh.set", size: "coarse" },
    ],
  })
}

const run = async (session: ReturnType<typeof createSession>): Promise<StaticSummary> =>
  ((await ok(session, { cmd: "study.run" })).value as RunAnswered).summary as StaticSummary

describe("the loadpath version", () => {
  // A release bumps the desktop package only (electron-builder ships its version): the kept
  // results and the last-run note said 0.0.0, the server package's, in 0.1.0 and 0.1.1.
  it("is the desktop app's, never the 0.0.0 of a workspace package", () => {
    const desktop = join(import.meta.dirname, "..", "..", "desktop", "package.json")
    const pkg = JSON.parse(readFileSync(desktop, "utf8"))
    expect(LOADPATH_VERSION).toBe(pkg.version)
    expect(LOADPATH_VERSION).not.toBe("0.0.0")
  })
})

describe.skipIf(!existsSync(PASTIX_CCX) || !existsSync(SPOOLES_CCX))("the toolchain stamp", () => {
  it("is on every run, and a rerun on the other linear solver says how far the peak moved", async () => {
    const dir = tempDir()
    const study = join(dir, "bracket.loadpath.json")

    const first = testSession({ workDir: dir, tools: { ccx: PASTIX_CCX } })
    await setUp(first)
    const before = await run(first)
    expect(before.run.toolchain).toEqual({
      loadpath: LOADPATH_VERSION,
      ccx: expect.stringMatching(/^\d+(\.\d+)+$/),
      linearSolver: "pastix",
      gmsh: expect.stringMatching(/^\d+(\.\d+)+$/),
      occ: expect.stringMatching(/^\d+(\.\d+)+$/),
      elementType: "C3D10",
      meshSize: before.mesh.size,
    })
    expect(before.run.change).toBeNull()
    await ok(first, { cmd: "study.save", path: study }, maya)
    expect(existsSync(join(dir, "bracket.loadpath.toolchain.json"))).toBe(true)

    const second = testSession({ workDir: dir, tools: { ccx: SPOOLES_CCX } })
    await ok(second, { cmd: "study.open", path: study })
    const after = await run(second)
    expect(after.run.toolchain.linearSolver).toBe("spooles")
    expect(after.run.change?.sameSetup).toBe(true)
    const sentence = summaryRunChange(after)
    expect(sentence).toMatch(
      /^Since the last run the toolchain changed \(linear solver PaStiX → SPOOLES\); the trusted peak (did not move|moved from)/,
    )
  }, 600_000)
})

describe.skipIf(!existsSync(PASTIX_CCX))("a ccx that does not say its version", () => {
  it("still solves: the stamp only records what the tools said, it never stops a run", async () => {
    // The real ccx behind a wrapper that answers `ccx -v` with nothing, as a stand-in or an
    // unusual build would.
    const bin = tempDir("loadpath-silent-ccx-")
    const silent = join(bin, "ccx")
    writeFileSync(silent, `#!/bin/sh\n[ "$1" = "-v" ] && exit 0\nexec "${PASTIX_CCX}" "$@"\n`, {
      mode: 0o755,
    })
    const session = testSession({ workDir: tempDir(), tools: { ccx: silent } })
    await setUp(session)
    const summary = await run(session)
    expect(summary.run.toolchain.ccx).toBeNull()
    expect(summary.run.toolchain.linearSolver).toBe("pastix")
  }, 120_000)
})
