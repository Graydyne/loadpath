import { spawn } from "node:child_process"
import { describe, expect, it } from "vitest"
import {
  MESH_HELPER,
  descendantsRunning,
  meshLimitFailure,
  parsePs,
  withMeshLimit,
} from "../src/mesh-limit.ts"
import { stage } from "../src/simjeb-report.ts"

/** A stand-in mesh helper that runs `seconds`: a child whose command names the helper script. */
const helper = (seconds: number) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn("sh", ["-c", `sleep ${seconds}; : ${MESH_HELPER}`])
    child.on("exit", (code, signal) =>
      signal === null && code === 0 ? resolve() : reject(new Error(`helper ${signal}`)),
    )
  })

/** A solve pass (no helper) longer than a 2 s limit, then a remesh well inside it. */
const solveThenRemesh = async () => {
  await new Promise((r) => setTimeout(r, 2500))
  await helper(1.5)
  return "refined"
}

describe("the benchmark's mesh limit", () => {
  it("finds only this process's mesh helpers, at any depth", () => {
    const rows = parsePs(
      [
        "  100     1 node simjeb-main.ts",
        "  101   100 python /x/mesh_step.py",
        "  102   100 sh -c wrapper",
        "  103   102 python /x/mesh_step.py",
        "  104   102 python /x/import_step.py",
        "  200     1 python /other/agent/mesh_step.py",
      ].join("\n"),
    )
    expect(descendantsRunning(rows, 100, MESH_HELPER)).toEqual([101, 103])
  })

  it("reports a capped study as a mesh failure", () => {
    expect(stage(meshLimitFailure(120))).toBe("mesh")
  })

  it("leaves the study alone without a limit", async () => {
    await expect(withMeshLimit(null, async () => 42)).resolves.toBe(42)
  })

  it("kills a mesh helper that runs over the limit and reports the timeout", async () => {
    const started = performance.now()
    await expect(withMeshLimit(1, () => helper(30))).rejects.toThrow(meshLimitFailure(1))
    expect(performance.now() - started).toBeLessThan(10_000)
  })

  it("times each mesh helper from its own start, not the study's", async () => {
    await expect(withMeshLimit(2, solveThenRemesh)).resolves.toBe("refined")
  })
})
