import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { sampleFiles } from "@loadpath/contracts"
import { BUNDLED_SAMPLES } from "@loadpath/packaging/app-resources"

/*
 * Every sample the app offers (contracts SAMPLES) is shipped in its resources and required there
 * by the afterPack check, so a packaged app cannot be missing one.
 */

interface FileSet {
  readonly from: string
  readonly to: string
  readonly filter?: readonly string[]
}

const extraResources = (): readonly FileSet[] => {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as {
    build: { extraResources: readonly FileSet[] }
  }
  return pkg.build.extraResources
}

describe("bundled samples", () => {
  it("are the ones packaging requires", () => {
    expect(BUNDLED_SAMPLES.toSorted()).toEqual(sampleFiles().toSorted())
  })

  it("are copied from the repo's examples into resources/samples", () => {
    const samples = extraResources().find((r) => r.to === "samples")
    expect(samples?.from).toBe("../../examples")
    expect((samples?.filter ?? []).toSorted()).toEqual(sampleFiles().toSorted())
  })
})
