import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { commandText } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, newSession, ok, tempDir } from "./helpers.ts"

/*
 * Spec 51 G1: the L-bracket's file re-written to say its lengths are in metres reads 1000 times
 * too large. study.check says so and offers re-importing it read as millimetres, which re-matches
 * supports and loads to their faces; the study file keeps that reading through its history.
 */

const inMetres = async (dir: string): Promise<string> => {
  const text = await readFile(example("l-bracket"), "latin1")
  const path = join(dir, "l-bracket-m.step")
  await writeFile(path, text.replace("SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT($,.METRE.)"), "latin1")
  return path
}

const sizeProblems = (session: ReturnType<typeof newSession>) =>
  session.snapshot().problems.filter((p) => p.code === "SuspiciousPartSize")

describe("a part whose file says the wrong length unit", () => {
  it("is flagged with one fix, which re-imports it in mm and keeps supports and loads", async () => {
    const dir = tempDir()
    const path = await inMetres(dir)
    const session = newSession()
    const imported = await ok(session, { cmd: "geometry.import", path })
    expect((imported.value as { declaredUnit: unknown }).declaredUnit).toBe("m")
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, {
      cmd: "support.add",
      kind: "fixed",
      target: { query: { kind: "hole", diameter: "6500 mm ± 100 mm" } },
    })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })

    const [problem, ...others] = sizeProblems(session)
    expect(others).toEqual([])
    expect(problem?.severity).toBe("warning")
    expect(problem?.message).toContain("the file says its lengths are in metres")
    expect(problem?.message).toContain("re-import it with lengths read as millimetres")
    const command = { cmd: "geometry.import", path, units: "mm" } as const
    expect(problem?.command).toEqual(command)
    expect(problem?.fix).toContain(commandText(command))

    const reread = await ok(session, command)
    const value = reread.value as { declaredUnit: unknown; rematch: { lost: unknown[] } }
    expect(value.declaredUnit).toBe("m")
    expect(value.rematch.lost).toEqual([])
    expect(sizeProblems(session)).toEqual([])
    const snap = session.snapshot()
    expect(snap.items.map((i) => [i.id, i.status])).toEqual([
      ["support-1", "ok"],
      ["load-1", "ok"],
    ])
    if (snap.geometry.status !== "loaded") throw new Error("not loaded")
    expect(snap.geometry.declaredUnit).toBe("m")
    expect(snap.geometry.readAs).toBe("mm")
    const { min, max } = snap.geometry.bbox
    expect(Math.max(...max.map((hi, i) => hi - (min[i] ?? 0)))).toBeLessThan(200)

    // Reopened, the study reads the part in mm again, from the import in its history.
    const file = join(dir, "bracket.loadpath.json")
    await ok(session, { cmd: "study.save", path: file })
    const reopened = newSession()
    await ok(reopened, { cmd: "study.open", path: file })
    expect(sizeProblems(reopened)).toEqual([])
    const again = reopened.snapshot().geometry
    expect(again.status === "loaded" ? again.readAs : null).toBe("mm")
  })
})
