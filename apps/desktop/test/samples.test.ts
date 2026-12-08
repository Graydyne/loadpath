import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { sampleFiles } from "@loadpath/contracts"
import { BUNDLED_SAMPLES } from "@loadpath/packaging/app-resources"

/*
 * Every sample the app offers (contracts SAMPLES) is shipped in its resources and required there
 * by the afterPack check, so a packaged app cannot be missing one.
 */

const FileSet = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  filter: Schema.optionalKey(Schema.Array(Schema.String)),
})
const PackageJson = Schema.Struct({
  build: Schema.Struct({ extraResources: Schema.Array(FileSet) }),
})

const extraResources = (): readonly (typeof FileSet.Type)[] =>
  Schema.decodeUnknownSync(PackageJson)(
    JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")),
  ).build.extraResources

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
