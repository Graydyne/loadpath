import { Result } from "effect"
import { loadSamplePins, sweepLine, sweepReasons, sweepSample } from "./samples.ts"

/*
 * `bun run bench:sweep [sample,...]`: solve each shipped sample at every mesh its pin lists and
 * print the numbers per mesh. Exits 1 when a trusted verdict depends on the mesh (sweepReasons).
 */

const only = process.argv[2]?.split(",")
const pins = loadSamplePins()
if (Result.isFailure(pins)) {
  console.error(pins.failure)
  process.exit(2)
}
let failed = false
for (const pin of pins.success.samples) {
  if (only !== undefined && !only.includes(pin.sample)) continue
  const swept = await sweepSample(pin)
  if (Result.isFailure(swept)) {
    console.error(`  FAIL     ${pin.sample}: ${swept.failure}`)
    failed = true
    continue
  }
  for (const r of swept.success) console.warn(sweepLine(pin.sample, r))
  const reasons = sweepReasons(swept.success)
  if (reasons.length > 0) failed = true
  console.warn(
    `  ${reasons.length === 0 ? "pass" : "FAIL"}     ${pin.sample} across meshes${reasons.length === 0 ? "" : `: ${reasons.join("; ")}`}`,
  )
}
process.exit(failed ? 1 : 0)
