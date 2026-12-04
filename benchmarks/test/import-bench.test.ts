import { describe, expect, it } from "vitest"
import { type FileRun, markdown, outcome, summarise } from "../src/import-bench.ts"

const imported = (seconds: number) =>
  ({ ok: true, seconds, faces: 10, repairs: [], issues: {} }) as const
const meshed = (seconds: number) =>
  ({ ok: true, seconds, elements: 1000, minSICN: 0.3, surfaceFixes: [] }) as const

const runs: FileRun[] = [
  { file: "a.step", corpus: "abc", import: imported(1), mesh: meshed(10) },
  {
    file: "b.step",
    corpus: "abc",
    import: imported(3),
    mesh: { ok: false, seconds: 300, code: "BenchTimeout", message: "stopped" },
  },
  {
    file: "c.step",
    corpus: "nist",
    import: { ok: false, seconds: 0.5, code: "NoSolid", message: "no solid | at all" },
    mesh: null,
  },
]

describe("the import benchmark's summary", () => {
  it("counts a file as meshed only when it imported and meshed", () => {
    const [abc, nist, all] = summarise(runs)
    expect(abc).toEqual({
      corpus: "abc",
      import: { passed: 2, total: 2 },
      mesh: { passed: 1, total: 2 },
      medianImportSeconds: 2,
      medianMeshSeconds: 10,
    })
    expect(nist?.mesh).toEqual({ passed: 0, total: 1 })
    expect(all?.import).toEqual({ passed: 2, total: 3 })
  })

  it("says where each file stopped, and keeps table cells intact", () => {
    expect(runs.map(outcome)).toEqual(["ok", "mesh failed: BenchTimeout", "import failed: NoSolid"])
    expect(markdown(runs)).toContain(
      "| c.step | import failed: NoSolid | 0.5 s | — | no solid / at all |",
    )
  })
})
