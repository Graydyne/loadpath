import { copyFileSync, existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { materialLibrary } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { EXAMPLES, ok, tempDir, testSession } from "./helpers.ts"

/*
 * The design loop at the server boundary: a goal set on the study, the plate re-exported over one
 * file in four versions, each re-imported and run. The list ranks them; only a version that is
 * trusted and keeps the safety factor target can be best, and the list survives a reopen.
 */

const variant = (name: string) => join(EXAMPLES, "rematch", `plate-with-hole--${name}.step`)

const SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "face.-X" },
  { cmd: "load.add", kind: "force", target: "face.+X", value: "20 kN", direction: "+X" },
  { cmd: "mesh.set", size: "5 mm" },
  { cmd: "study.set", targetSafetyFactor: 2 },
]

// Thicker (320 g, safety factor 2.27), no hole (271 g, 4.21), the original (267 g, 1.88: misses
// the target) and twin holes (263 g, 2.08: the lightest that keeps it). Another platform's mesh moves
// the last digits (Linux x64: 2.26, 4.21, 1.90, 2.07), so each line is held to its own run's factor.
const VERSIONS = ["thicker", "hole-removed", "same", "twin-holes"] as const

describe("the design loop", () => {
  it("ranks each version against the goal, and only one that keeps the targets is best", async () => {
    const dir = tempDir()
    const part = join(dir, "plate.step")
    const studyPath = join(dir, "plate.loadpath.json")
    copyFileSync(variant(VERSIONS[0]), part)
    const session = testSession({ workDir: dir })
    await ok(session, { cmd: "geometry.import", path: part })
    await ok(session, { cmd: "study.apply", commands: SETUP })
    await ok(session, { cmd: "study.goal", goal: { minimise: "mass" } })
    await ok(session, { cmd: "study.save", path: studyPath })

    const lines: string[] = []
    const factors: string[] = []
    for (const version of VERSIONS) {
      copyFileSync(variant(version), part)
      await ok(session, { cmd: "study.run", reimport: true })
      const summary = session.snapshot().results?.summary
      if (summary?.analysis !== "static") throw new Error("no static results")
      lines.push(summary.design?.line ?? "")
      factors.push(summary.peaks.safetyFactor.min?.toFixed(2) ?? "none")
    }

    expect(lines).toEqual([
      `Candidate 1: 320 g, safety factor ${factors[0]} (target ≥ 2). Best so far.`,
      `Candidate 2: 271 g, safety factor ${factors[1]} (target ≥ 2). New best, 15% lighter than candidate 1.`,
      `Candidate 3 would be lighter (267 g) but misses the safety factor target: safety factor ${factors[2]} (target ≥ 2). Best is still candidate 2 (271 g).`,
      `Candidate 4: 263 g, safety factor ${factors[3]} (target ≥ 2). New best, 3% lighter than candidate 2.`,
    ])
    const design = session.snapshot().design
    expect(design?.best).toBe(4)
    expect(design?.candidates.map((c) => c.eligible)).toEqual([true, true, false, true])
    // The list is kept beside the study after each run, not only when it is saved.
    expect(existsSync(join(dir, "plate.loadpath.results", "candidates.json"))).toBe(true)

    // A new goal re-ranks the same runs without a run: the safest version is now best,
    await ok(session, { cmd: "study.goal", goal: { maximise: "safetyFactor" } })
    expect(session.snapshot().design?.best).toBe(2)
    // and the results are still current: a goal is not part of what the solver sees.
    expect(session.snapshot().results?.stale).toBe(false)
    await ok(session, { cmd: "study.goal", goal: { minimise: "mass" } })
    await ok(session, { cmd: "study.save" })

    const reopened = testSession({ workDir: dir })
    await ok(reopened, { cmd: "study.open", path: studyPath })
    const kept = reopened.snapshot().design
    expect(kept?.candidates.map((c) => c.n)).toEqual([1, 2, 3, 4])
    expect(kept?.best).toBe(4)
    // A version run again keeps its number and is said as itself again, never a new best; the
    // next new one carries on from 5.
    copyFileSync(variant("thicker"), part)
    await ok(reopened, { cmd: "study.run", reimport: true })
    expect(reopened.snapshot().design?.candidates.map((c) => c.n)).toEqual([1, 2, 3, 4])
    expect(reopened.snapshot().results?.summary.design?.line).toBe(
      `Candidate 1 again (the same version): 320 g, safety factor ${factors[0]} (target ≥ 2). Best is still candidate 4 (263 g).`,
    )
    copyFileSync(variant("twin-holes"), part)
    await ok(reopened, { cmd: "study.run", reimport: true })
    expect(reopened.snapshot().results?.summary.design?.line).toBe(
      `Candidate 4 again (the same version): 263 g, safety factor ${factors[3]} (target ≥ 2). Back to the best so far.`,
    )
    expect(reopened.snapshot().design?.candidates.map((c) => c.n)).toEqual([1, 2, 3, 4])
    copyFileSync(variant("fillet-added"), part)
    await ok(reopened, { cmd: "study.run", reimport: true })
    expect(reopened.snapshot().design?.candidates.at(-1)?.n).toBe(5)
  })

  it("never makes a version best that moves too far for a linear analysis", async () => {
    const dir = tempDir()
    const part = join(dir, "plate.step")
    copyFileSync(variant("hole-removed"), part)
    const session = testSession({ workDir: dir })
    await ok(session, { cmd: "geometry.import", path: part })
    await ok(session, { cmd: "study.apply", commands: SETUP })
    const { E, nu, yield: yieldStrength } = materialLibrary["al-6061-t6"]
    // 6061-T6 with its modulus in MPa: the same stress and safety factor, 1000 times the motion.
    await ok(session, {
      cmd: "material.assign",
      custom: {
        name: "Typo",
        E: `${E / 1000} MPa`,
        nu,
        density: "2.7 g/cm^3",
        yield: `${yieldStrength} MPa`,
      },
    })
    await ok(session, { cmd: "study.goal", goal: { minimise: "mass" } })
    await ok(session, { cmd: "study.run" })
    const { design, results } = session.snapshot()
    expect(results?.summary.verdict.outcome).toBe("unchecked")
    expect(design?.best).toBeNull()
    expect(design?.candidates[0]).toMatchObject({
      eligible: false,
      brief: "moves too far to judge",
    })
    expect(results?.summary.design?.line).toMatch(
      /^Candidate 1: 270 g; it moves too far to judge: [\d.,]+ % of its size, further than a linear analysis can follow\. No candidate meets the goal yet\.$/,
    )
  })

  it("opens a study whose kept candidates another version wrote, without them", async () => {
    const dir = tempDir()
    const part = join(dir, "plate.step")
    const studyPath = join(dir, "plate.loadpath.json")
    copyFileSync(variant("same"), part)
    const session = testSession({ workDir: dir })
    await ok(session, { cmd: "geometry.import", path: part })
    await ok(session, { cmd: "study.apply", commands: SETUP })
    await ok(session, { cmd: "study.goal", goal: { minimise: "mass" } })
    await ok(session, { cmd: "study.run" })
    await ok(session, { cmd: "study.save", path: studyPath })
    // A list from a later format (or a damaged one): read as no list, never a failed open.
    const kept = join(dir, "plate.loadpath.results", "candidates.json")
    writeFileSync(
      kept,
      JSON.stringify({ format: "loadpath.candidates", version: 9, records: [{}] }),
    )
    const reopened = testSession({ workDir: dir })
    await ok(reopened, { cmd: "study.open", path: studyPath })
    const snap = reopened.snapshot()
    expect(snap.results?.stale).toBe(false)
    expect(snap.design?.candidates).toEqual([])
    expect(snap.results?.summary.design).toBeUndefined()
  })

  it("keeps no candidates while the study has no goal", async () => {
    const dir = tempDir()
    const part = join(dir, "plate.step")
    copyFileSync(variant("same"), part)
    const session = testSession({ workDir: dir })
    await ok(session, { cmd: "geometry.import", path: part })
    await ok(session, { cmd: "study.apply", commands: SETUP })
    await ok(session, { cmd: "study.run" })
    expect(session.snapshot().design).toBeUndefined()
    expect(session.snapshot().results?.summary.design).toBeUndefined()
  })
})
