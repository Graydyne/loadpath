import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { ccxPath, loadExpected, runSpike } from "../spikes/assemblies/spike-runner.ts"
import { SPIKE_NAMES } from "../spikes/assemblies/spikes.ts"

// The assembly specs are built on these answers (docs/specs/assemblies/00-foundation.md section
// 6): a ccx that flips one, passing or failing, changes a spec before it changes a result.
const ccx = ccxPath("pastix")
const work = mkdtempSync(join(tmpdir(), "loadpath-spikes-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

describe.skipIf(ccx === null)("CalculiX assembly spikes keep their recorded verdicts", () => {
  for (const spike of SPIKE_NAMES) {
    it(spike, async () => {
      const expected = loadExpected(spike)
      const outcome = await runSpike(spike, expected, "pastix", ccx ?? "", work)
      expect(outcome.verdict).toEqual(expected.verdict)
    })
  }
})
