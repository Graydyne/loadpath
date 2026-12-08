import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import type { GeometryQueryResult, StudySnapshot } from "@loadpath/contracts"
import { createSession, resolveTools } from "@loadpath/server"
import { exitOnSignals } from "@loadpath/tools"
import { Result } from "effect"
import { format, resolveConfig } from "prettier"
import { acquireRunLock } from "./lock.ts"
import {
  CASES,
  type EditRun,
  type Expected,
  type Observed,
  type RematchCase,
  type Spot,
  type TargetKey,
  type TargetRun,
  expectedAfter,
  grade,
  rematchFailed,
  rematchMarkdown,
  targetName,
  totals,
} from "./rematch.ts"
import { REMATCH, withMarkedBlock } from "./report.ts"

/*
 * `bun run bench:rematch`: set up each sample part, import each edit of it over the open study and
 * grade every support, load, named set and mesh control (benchmarks/src/rematch.ts). Writes
 * benchmarks/runs/rematch/report.json; `--publish` also writes the re-import section of REPORT.md.
 * Exits 1 when a target lands on a wrong face without asking, or the rate misses O4.
 *
 *   --part NAME   only this sample part (l-bracket, hook, plate-with-hole); repeatable
 *   --publish     write the section of REPORT.md
 */

const ROOT = resolve(import.meta.dirname, "..", "..")
const EXAMPLES = join(ROOT, "examples")
const { values } = parseArgs({
  options: {
    part: { type: "string", multiple: true },
    publish: { type: "boolean", default: false },
  },
})
const runsDir = join(ROOT, "benchmarks", "runs")
const outDir = join(runsDir, "rematch")
const lock = acquireRunLock(outDir)
if (Result.isFailure(lock)) {
  console.error(lock.failure)
  process.exit(2)
}
process.on("exit", lock.success)
exitOnSignals()

const TOOLS = resolveTools()
const AUTHOR = { kind: "agent", name: "loadpath-bench" } as const
const log = (line: string) => process.stderr.write(`${line}\n`)

type Session = ReturnType<typeof createSession>

const must = async (session: Session, command: unknown): Promise<unknown> => {
  const result = await session.execute(command, AUTHOR)
  if (!result.ok) throw new Error(`${JSON.stringify(command)}: ${result.error.message}`)
  return result.value
}

/** The faces of the nearest face of the spot's kind on the current part. */
const facesAt = async (session: Session, spot: Spot): Promise<readonly string[]> => {
  const query = {
    kind: spot.kind,
    near: spot.at,
    count: 1,
    ...(spot.normal === undefined ? {} : { normal: spot.normal }),
  }
  const found = (await must(session, {
    cmd: "geometry.query",
    target: { query },
  })) as GeometryQueryResult
  return found.matches.flatMap((m) => m.faces)
}

const spotsOf = (expected: Expected): readonly Spot[] =>
  "removed" in expected ? [] : "on" in expected ? expected.on : expected.fewer

const observedOf = (snapshot: StudySnapshot, key: TargetKey): Observed => {
  if ("selection" in key) {
    const set = snapshot.selections.find((s) => s.name === key.selection)
    if (set === undefined) throw new Error(`no named set ${key.selection}`)
    return { status: set.status, faces: set.members.flatMap((m) => m.faces) }
  }
  const item = snapshot.items.find((i) => i.id === key.item)
  if (item === undefined || item.status === null) throw new Error(`no targeted item ${key.item}`)
  return { status: item.status, faces: item.faces }
}

const runEdit = async (
  bench: RematchCase,
  edit: RematchCase["edits"][number],
): Promise<EditRun> => {
  const started = performance.now()
  const scratchDir = join(outDir, bench.part, edit.slug)
  rmSync(scratchDir, { recursive: true, force: true })
  mkdirSync(scratchDir, { recursive: true })
  const session = createSession({ workDir: EXAMPLES, scratchDir, tools: TOOLS })
  const seconds = () => (performance.now() - started) / 1000
  await must(session, { cmd: "geometry.import", path: join(EXAMPLES, `${bench.part}.step`) })
  await must(session, { cmd: "study.apply", commands: bench.setup })
  const edited = join(EXAMPLES, "rematch", `${bench.part}--${edit.slug}.step`)
  const imported = await session.execute({ cmd: "geometry.import", path: edited }, AUTHOR)
  if (!imported.ok)
    return {
      part: bench.part,
      edit,
      failure: imported.error.message,
      targets: [],
      seconds: seconds(),
    }
  const snapshot = session.snapshot()
  const targets: TargetRun[] = []
  for (const target of bench.targets) {
    const expected = expectedAfter(target, edit)
    const expectedFaces = (
      await Promise.all(spotsOf(expected).map((s) => facesAt(session, s)))
    ).flat()
    const observed = observedOf(snapshot, target.key)
    targets.push({
      part: bench.part,
      edit: edit.slug,
      target: targetName(target.key),
      what: target.what,
      expected,
      observed,
      expectedFaces,
      grade: grade(expected, observed, expectedFaces),
    })
  }
  return { part: bench.part, edit, failure: null, targets, seconds: seconds() }
}

const chosen = CASES.filter((c) => values.part === undefined || values.part.includes(c.part))
const runs: EditRun[] = []
for (const bench of chosen) {
  for (const edit of bench.edits) {
    const run = await runEdit(bench, edit)
    runs.push(run)
    const detail = run.targets
      .filter((t) => t.grade !== "kept")
      .map(
        (t) =>
          `${t.target} ${t.grade} (${t.observed.faces.join(" ")} vs ${t.expectedFaces.join(" ")})`,
      )
      .join("; ")
    log(
      `${bench.part} ${edit.slug}: ${run.failure ?? (detail || "all kept")} (${run.seconds.toFixed(1)} s)`,
    )
  }
}

const t = totals(runs)
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, "report.json"), `${JSON.stringify({ totals: t, runs }, null, 2)}\n`)
log(
  `kept ${t.kept}/${t.surviving}, kept or confirm ${t.keptOrConfirm}/${t.surviving}, lost right ${t.lostRight}/${t.removed}, wrong ${t.wrong}`,
)

if (values.publish) {
  if (chosen.length !== CASES.length) {
    log("--publish needs every part; REPORT.md not updated")
  } else {
    // REPORT.md is also rewritten by `bun run bench`: hold its lock for the read-modify-write.
    const suiteLock = acquireRunLock(runsDir)
    if (Result.isFailure(suiteLock)) {
      log(`${suiteLock.failure}; REPORT.md not updated`)
    } else {
      const reportPath = join(ROOT, "benchmarks", "REPORT.md")
      const current = existsSync(reportPath)
        ? readFileSync(reportPath, "utf8")
        : "# Loadpath verification report\n"
      const updated = withMarkedBlock(
        current,
        REMATCH,
        rematchMarkdown(runs, new Date().toISOString().slice(0, 10)),
      )
      writeFileSync(
        reportPath,
        await format(updated, { ...(await resolveConfig(reportPath)), filepath: reportPath }),
      )
      suiteLock.success()
      log(`Wrote the re-import section of ${reportPath}`)
    }
  }
}
process.exit(rematchFailed(t) ? 1 : 0)
