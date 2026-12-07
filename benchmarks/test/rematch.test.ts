import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  CASES,
  type EditRun,
  grade,
  rematchFailed,
  rematchMarkdown,
  totals,
} from "../src/rematch.ts"
import { REMATCH, keepingBlocks } from "../src/report.ts"

const hole = { kind: "hole", at: [0, 0, 0] } as const

const run = (g: "kept" | "wrong"): EditRun => ({
  part: "p",
  edit: { slug: "e", title: "E", moves: {} },
  failure: null,
  seconds: 0,
  targets: [
    {
      part: "p",
      edit: "e",
      target: "t",
      what: "t",
      expected: { on: [hole] },
      observed: { status: "ok", faces: [] },
      expectedFaces: [],
      grade: g,
    },
  ],
})

describe("re-import benchmark grading", () => {
  it("grades a target on another face with nothing asked as wrong, whatever its score", () => {
    expect(grade({ on: [hole] }, { status: "ok", faces: ["f2"] }, ["f1"])).toBe("wrong")
    expect(grade({ removed: true }, { status: "ok", faces: ["f2"] }, [])).toBe("wrong")
    expect(grade({ fewer: [hole] }, { status: "ok", faces: ["f1"] }, ["f1"])).toBe("wrong")
  })

  it("counts a right guess waiting for confirmation apart from a target kept outright", () => {
    expect(grade({ on: [hole] }, { status: "ok", faces: ["f1"] }, ["f1"])).toBe("kept")
    expect(grade({ on: [hole] }, { status: "needs-confirmation", faces: ["f1"] }, ["f1"])).toBe(
      "confirm",
    )
    expect(grade({ on: [hole] }, { status: "lost", faces: ["f1"] }, ["f1"])).toBe("asks")
    expect(grade({ removed: true }, { status: "lost", faces: ["f9"] }, [])).toBe("lost")
  })

  it("fails the run on one wrong target even when the rate passes", () => {
    const many = Array.from({ length: 20 }, () => run("kept"))
    expect(rematchFailed(totals(many))).toBe(false)
    expect(rematchFailed(totals([...many, run("wrong")]))).toBe(true)
  })

  it("writes its section between markers that a suite rewrite keeps", () => {
    const block = rematchMarkdown([], "2026-12-07")
    expect(block.startsWith(REMATCH.start)).toBe(true)
    expect(keepingBlocks("# Report\n", `# Old\n\n${block}\n`)).toContain(block)
  })

  it("has a STEP file for every edit, made by examples/make_parts.py", () => {
    const root = join(import.meta.dirname, "..", "..", "examples")
    for (const c of CASES) {
      expect(existsSync(join(root, `${c.part}.step`))).toBe(true)
      for (const e of c.edits)
        expect(existsSync(join(root, "rematch", `${c.part}--${e.slug}.step`)), e.slug).toBe(true)
    }
  })
})
