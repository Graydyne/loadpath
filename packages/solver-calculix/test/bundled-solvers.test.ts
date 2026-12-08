import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { checkoutOf } from "@loadpath/packaging/checkout"
import { PLATFORMS, builderTarget, hostPlatform } from "@loadpath/packaging/platform"
import { type BundledSolver, bundledSolvers } from "@loadpath/packaging/solvers"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { ccxSolvers, chooseSolver } from "../src/index.ts"
import { runLive } from "./fixtures.ts"

// The installer's tools for this machine, once `node packaging/src/build.ts` has staged them.
const host = hostPlatform()
const tools =
  host === null
    ? null
    : join(
        import.meta.dirname,
        "..",
        "..",
        "..",
        "packaging",
        "build",
        builderTarget(host),
        "tools",
      )
const manifest =
  tools !== null && existsSync(join(tools, "manifest.json"))
    ? Schema.decodeUnknownSync(
        Schema.Struct({
          platform: Schema.Literals(PLATFORMS),
          tools: Schema.Struct({ ccx: Schema.String }),
        }),
      )(JSON.parse(readFileSync(join(tools, "manifest.json"), "utf8")))
    : null

const GB = 1024 ** 3
const ORDER: readonly BundledSolver[] = ["pastix", "spooles", "iterative-scaling"]

describe.skipIf(manifest === null)("the bundled ccx (packaging/build)", () => {
  const ccx = join(tools ?? "", manifest?.tools.ccx ?? "")
  const shipped = bundledSolvers(manifest?.platform ?? "osx-arm64")

  it("has the solvers its platform ships (packaging/src/solvers.ts), as the app's probe finds them", async () => {
    const found = await runLive(ccxSolvers(ccx))
    expect(ORDER.filter((s) => found.has(s))).toEqual(shipped)
  })

  // Installers ship PaStiX where PASTIX_LICENCE allows (packaging/src/solvers.ts), SPOOLES always.
  it("picks the fastest shipped solver for a 200k-element study, and still fits a huge one", async () => {
    const found = await runLive(ccxSolvers(ccx))
    expect(found.has("spooles")).toBe(true)
    expect(chooseSolver(304_538, found, 24 * GB)).toBe(found.has("pastix") ? "pastix" : "spooles")
    expect(chooseSolver(3_000_000, found, 16 * GB)).toBe("iterative-scaling")
  })
})

// The PaStiX ccx built on this machine by scripts/setup-tools.sh --with-pastix.
const devPastix = join(
  checkoutOf(join(import.meta.dirname, "..", "..", "..")).tools,
  "ccx-pastix",
  "bin",
  "ccx",
)

describe.skipIf(!existsSync(devPastix))(
  "the PaStiX ccx built from source (.tools/ccx-pastix)",
  () => {
    it("picks PaStiX, and the memory guard still falls back when it does not fit", async () => {
      const found = await runLive(ccxSolvers(devPastix))
      expect(ORDER.filter((s) => found.has(s))).toEqual(ORDER)
      expect(chooseSolver(10_000, found, 16 * GB)).toBe("pastix")
      // 10k nodes: PaStiX's estimate (0.36 GB) does not fit in 60% of 0.5 GB; SPOOLES' (0.21 GB) does.
      expect(chooseSolver(10_000, found, 0.5 * GB)).toBe("spooles")
      expect(chooseSolver(3_000_000, found, 16 * GB)).toBe("iterative-scaling")
    })
  },
)
