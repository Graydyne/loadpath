import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { standardsLine } from "@loadpath/contracts"
import { STALE_STANDARDS } from "@loadpath/study"
import { describe, expect, it, vi } from "vitest"
import type { Session } from "../src/index.ts"
import {
  answer,
  claude,
  example,
  fail,
  maya,
  ok,
  reportText,
  solve,
  tempDir,
  testSession,
  testWorkspace,
  valueOf,
} from "./helpers.ts"

/*
 * Company standards (loadpath.standards.json) in a session: found above the study's folder, the
 * study judged against them (target, materials, required checks), the report saying which applied,
 * the study file recording them so a reopen says they changed, and a broken file leaving built-in
 * defaults in force with one plain error.
 */

const FILE_NAME = "loadpath.standards.json"

const writeStandards = (dir: string, rules: Record<string, unknown>) => {
  const path = join(dir, FILE_NAME)
  writeFileSync(path, JSON.stringify({ name: "Acme standards", version: "3", ...rules }, null, 2))
  return path
}

/** The bracket with a load, supports and a coarse mesh; `target` only when given. */
const setUp = async (session: Session, target?: number) => {
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "mesh.set", size: "coarse" },
      ...(target === undefined ? [] : [{ cmd: "study.set", targetSafetyFactor: target }]),
    ],
  })
}

const inForceOf = (session: Session) => session.snapshot().standards.inForce

const problemCodes = async (session: Session) =>
  (await answer(session, { cmd: "study.check" })).problems.map((p) => p.code)

const plane = (normal: string) => ({ query: { kind: "plane", normal } })

describe("a part that yields locally", () => {
  it("is lowered below company standard like any other pass", async () => {
    const dir = tempDir("loadpath-standards-")
    writeStandards(dir, { mesh: { maxElementSize: "1 mm" } })
    const session = testSession({ workDir: dir })
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await ok(session, {
      cmd: "study.apply",
      commands: [
        {
          cmd: "material.assign",
          custom: {
            name: "Test steel",
            E: "200 GPa",
            nu: 0.3,
            density: "7.85 g/cm^3",
            yield: "250 MPa",
            plastic: {
              points: [
                { stress: "250 MPa", strain: 0 },
                { stress: "300 MPa", strain: 0.1 },
              ],
              source: "A bilinear curve stated by this test",
            },
          },
        },
        ...["-X", "-Y", "-Z"].map((normal) => ({
          cmd: "support.add",
          kind: "sliding",
          target: plane(normal),
        })),
        {
          cmd: "load.add",
          kind: "force",
          target: plane("+X"),
          value: "27 kN",
          direction: "+X",
        },
        { cmd: "mesh.set", size: "5 mm" },
        { cmd: "study.set", analysis: { type: "static", plasticity: true } },
      ],
    })
    const { verdict } = await solve(session)
    expect(verdict).toMatchObject({ outcome: "belowStandard", pass: false })
    expect(verdict.headline).toMatch(/^Holds, below company standard: 4% plastic strain/)
  }, 240_000)
})

describe("finding the standards file", () => {
  it("walks up from the study's folder and stops at the first file it finds", async () => {
    const root = tempDir("loadpath-standards-")
    const team = join(root, "team")
    const study = join(team, "bracket")
    mkdirSync(study, { recursive: true })
    writeStandards(root, { name: "Company-wide" })
    const nearest = writeStandards(team, { name: "Team" })

    const session = testSession({ workDir: study })
    await setUp(session)
    const found = inForceOf(session)
    expect(found.state === "applied" && found.path).toBe(nearest)
    expect(found.state === "applied" && found.stamp.name).toBe("Team")

    // Taken away, the next one up applies at the next check.
    rmSync(nearest)
    await problemCodes(session)
    const next = inForceOf(session)
    expect(next.state === "applied" && next.stamp.name).toBe("Company-wide")
  }, 120_000)

  it("follows the file a person chooses, and refuses an agent choosing one", async () => {
    const dir = tempDir("loadpath-standards-")
    const elsewhere = tempDir("loadpath-standards-chosen-")
    const chosen = writeStandards(elsewhere, { name: "Chosen" })
    const workspace = testWorkspace({ workDir: dir })

    const refused = await workspace.execute({ cmd: "standards.use", path: chosen }, claude)
    expect(refused.ok).toBe(false)

    const reply = await workspace.execute({ cmd: "standards.use", path: chosen }, maya)
    if (!reply.ok) throw new Error(reply.error.message)
    const value = valueOf("standards.use", reply)
    expect(value.inForce.state === "applied" && value.inForce.chosen).toBe(true)
    // Every tab follows it, a new one too.
    expect((await workspace.execute({ cmd: "tab.open" }, maya)).ok).toBe(true)
    const tab = workspace.shown().snapshot().standards.inForce
    expect(tab.state === "applied" && tab.stamp.name).toBe("Chosen")
  }, 120_000)
})

describe("a study judged against the company standards", () => {
  it("takes the company's minimum safety factor as its target when it sets none", async () => {
    const dir = tempDir("loadpath-standards-")
    writeStandards(dir, { minimumSafetyFactor: { default: 2 } })
    const session = testSession({ workDir: dir })
    await setUp(session)
    const summary = await solve(session)
    expect(summary.peaks.safetyFactor.target).toBe(2)
    expect(summary.verdict.notes).toContain("Target safety factor 2.0 from Acme standards v3.")
    // The study itself keeps no target of its own: the standard sets it.
    expect(session.snapshot().analysis).toMatchObject({ criteria: { targetSafetyFactor: null } })
  }, 300_000)

  it("holds only as 'below company standard' with a lower target the result does not meet", async () => {
    const dir = tempDir("loadpath-standards-")
    const session = testSession({ workDir: dir })
    // First without standards, for the bracket's own safety factor.
    await setUp(session)
    const plain = await solve(session)
    const sf = plain.peaks.safetyFactor.min
    if (sf === null) throw new Error("no safety factor")
    const minimum = Math.ceil(sf * 2)
    writeStandards(dir, { minimumSafetyFactor: { default: minimum } })
    await ok(session, { cmd: "study.set", targetSafetyFactor: sf / 2 })

    const problems = (await answer(session, { cmd: "study.check" })).problems
    const below = problems.find((p) => p.code === "BelowCompanyMinimum")
    expect(below?.message).toMatch(
      new RegExp(
        `^Below your company's minimum safety factor of ${minimum}\\.0 \\(Acme standards v3\\)`,
      ),
    )

    const judged = await solve(session)
    expect(judged.verdict.outcome).toBe("belowStandard")
    expect(judged.verdict.pass).toBe(false)
    expect(judged.verdict.headline).toMatch(/^Holds, below company standard/)
    expect(judged.standards?.state === "applied" && judged.standards.deviations).toHaveLength(1)
  }, 300_000)

  it("warns about a material the standards forbid, naming the company's materials", async () => {
    const dir = tempDir("loadpath-standards-")
    writeStandards(dir, {
      materials: {
        forbid: ["al-6061-t6"],
        company: [
          {
            id: "acme-6061-plate",
            name: "6061-T6 plate (ACME-M-12)",
            E: "68.9 GPa",
            nu: 0.33,
            density: "2.70 g/cm^3",
            yield: "240 MPa",
            source: "ACME-M-12 rev C",
          },
        ],
      },
    })
    const session = testSession({ workDir: dir })
    await setUp(session)
    const problem = (await answer(session, { cmd: "study.check" })).problems.find(
      (p) => p.code === "MaterialNotAllowed",
    )
    expect(problem?.fix).toContain("6061-T6 plate (ACME-M-12)")
    // An agent reads the company materials in the snapshot, and assigns one as a custom material.
    expect(session.snapshot().problems.map((p) => p.code)).toContain("MaterialNotAllowed")
  }, 120_000)

  it("caps trust until a required mesh-convergence study is done, naming the fix", async () => {
    const dir = tempDir("loadpath-standards-")
    writeStandards(dir, { require: { meshConvergence: true } })
    const session = testSession({ workDir: dir })
    await setUp(session, 1.5)
    const summary = await solve(session)
    const check = summary.quality.checks.find((c) => c.id === "standard")
    expect(check?.status).toBe("warn")
    expect(check?.message).toMatch(/Check mesh independence/)
    expect(summary.quality.badge).not.toBe("green")
  }, 300_000)
})

describe("the report under company standards", () => {
  it("says which standards applied, their fingerprint and the deviations", async () => {
    const dir = tempDir("loadpath-standards-")
    writeStandards(dir, {
      minimumSafetyFactor: { default: 1000 },
      report: { company: "Acme Widgets", documentPrefix: "ACME-FEA-", checkedBy: true },
    })
    const session = testSession({ workDir: dir })
    await setUp(session, 1.5)
    await solve(session)
    const inForce = inForceOf(session)
    if (inForce.state !== "applied") throw new Error("no standards applied")
    const path = join(dir, "report.html")
    await ok(session, { cmd: "report.export", path, format: "html" })
    const text = reportText(readFileSync(path, "utf8"))
    expect(text).toContain("Company standards")
    expect(text).toContain("Acme standards v3")
    expect(text).toContain(inForce.stamp.fingerprint.slice(0, 12))
    expect(text).toMatch(/below the minimum of 1,000\.0 in Acme standards v3/)
    expect(text).toContain("Acme Widgets")
    expect(text).toMatch(/ACME-FEA-\d{8}-[0-9a-f]{6}/)
    expect(text).toContain("Checked by")
  }, 300_000)
})

describe("the study file records the standards", () => {
  it("says on reopening that the standards changed, and the kept results are out of date", async () => {
    const dir = tempDir("loadpath-standards-")
    const standards = writeStandards(dir, { minimumSafetyFactor: { default: 2 } })
    const file = join(dir, "bracket.loadpath.json")
    const first = testSession({ workDir: dir })
    await setUp(first)
    await ok(first, { cmd: "study.save", path: file })
    await solve(first)
    expect(JSON.parse(readFileSync(file, "utf8")).standards.name).toBe("Acme standards")
    await first.close()

    writeFileSync(
      standards,
      JSON.stringify({ name: "Acme standards", version: "4", minimumSafetyFactor: { default: 3 } }),
    )
    const second = testSession({ workDir: dir })
    await ok(second, { cmd: "study.open", path: file })
    const snap = second.snapshot()
    expect(snap.standards.changed).toBe(
      "The company standards changed since this study was saved: Acme standards v3 → Acme standards v4.",
    )
    expect(snap.results?.stale).toBe(true)
    expect(snap.results?.staleReason).toBe(STALE_STANDARDS)
    // Run again: judged against the new standards, not answered from the kept run.
    const again = await answer(second, { cmd: "study.run" })
    expect(again.outcome).not.toBe("alreadyFresh")
  }, 300_000)
})

describe("a standards file with an error", () => {
  it("leaves built-in defaults in force and says why once, naming the file and the field", async () => {
    const dir = tempDir("loadpath-standards-")
    const path = writeStandards(dir, { minimumSafetyFactor: { default: "two" } })
    const session = testSession({ workDir: dir })
    await setUp(session, 1.5)
    const inForce = inForceOf(session)
    expect(inForce.state).toBe("error")
    if (inForce.state !== "error") return
    // Agents get the path and the dotted field; the person one sentence with the file's name.
    expect(inForce.message).toContain(path)
    expect(inForce.field).toBe("minimumSafetyFactor.default")
    expect(inForce.plain).toBe(
      'Company standards not applied: the minimum safety factor must be a number (it says "two").',
    )
    expect(standardsLine(inForce)).toBe(inForce.plain)
    const problems = (await answer(session, { cmd: "study.check" })).problems
    expect(problems.find((p) => p.code === "StandardsFileInvalid")?.message).toBe(inForce.plain)

    // The study still runs, judged by its own target.
    const summary = await solve(session)
    expect(summary.peaks.safetyFactor.target).toBe(1.5)
    expect(summary.standards?.state).toBe("error")
  }, 300_000)

  it("applies the file once the person fixes it, with no command in between", async () => {
    const dir = tempDir("loadpath-standards-")
    writeStandards(dir, { minimumSafetyFactor: { default: "two" } })
    const session = testSession({ workDir: dir, follow: { settleMs: 20, checkMs: 50 } })
    await vi.waitFor(() => expect(inForceOf(session).state).toBe("error"))
    writeStandards(dir, { minimumSafetyFactor: { default: 2 } })
    await vi.waitFor(() => expect(inForceOf(session).state).toBe("applied"), { timeout: 5000 })
  })

  it("is refused for an agent trying to fix the choice itself", async () => {
    const dir = tempDir("loadpath-standards-")
    const session = testSession({ workDir: dir })
    const error = await fail(session, { cmd: "standards.use", path: null }, claude)
    expect(error.message).toBe("Only a person can choose which company standards apply.")
  })
})
