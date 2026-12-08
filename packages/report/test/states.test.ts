/**
 * Writes one report per state with real headless renders when LOADPATH_REPORT_STATES=<dir>, for
 * the design-rule checker and screenshots (the app's /states gallery has the same states):
 *   LOADPATH_REPORT_STATES=/tmp/report-states bun run vitest run --project report states
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "vitest"
import { buildReport } from "../src"
import { fixtureImages } from "./images"
import { stateInputs } from "./states"

const out = process.env.LOADPATH_REPORT_STATES

describe.skipIf(!out)("report states", () => {
  it("writes one report per state", { timeout: 120_000 }, () => {
    const dir = out ?? "report-states"
    mkdirSync(dir, { recursive: true })
    for (const [name, state] of stateInputs()) {
      const images = fixtureImages(
        state.summary,
        state.snapshot.material?.yield ?? null,
        state.snapshot.studyName,
      )
      writeFileSync(join(dir, `${name}.html`), buildReport({ ...state, images }))
    }
  })
})
