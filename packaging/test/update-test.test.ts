import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  leftJob,
  strayCopies,
  testAppFolders,
  withAgentPort,
  withHiddenStart,
} from "../src/update-test.ts"

// The updater test runs beside the person's own Loadpath: what it kills and what it deletes must
// only ever be the test app's.
describe("the updater test", () => {
  const app = "/tmp/test/run/installed/LoadpathUpdateTest.app/Contents/MacOS/LoadpathUpdateTest"

  // A version from before --test-copy looks for agents, and for another copy, on this constant.
  it("builds every version with a port of its own in place of the person's", () => {
    const contracts = readFileSync(
      join(import.meta.dirname, "../../packages/contracts/src/desktop.ts"),
      "utf8",
    )
    const built = withAgentPort(contracts, 51234)
    expect(built).toContain("export const AGENT_PORT = 51234\n")
    expect(built).not.toMatch(/AGENT_PORT = 7878/)
    expect(() => withAgentPort("export const PORT = 7878\n", 51234)).toThrow(/AGENT_PORT/)
  })

  it("builds every version off the screen before anything else in it runs", () => {
    const main = readFileSync(join(import.meta.dirname, "../../apps/desktop/src/main.ts"), "utf8")
    expect(withHiddenStart(main).split("\n")[0]).toBe('import "./hidden-start.ts"')
  })

  it("kills only a copy of the test app that it did not start", () => {
    const listing = [
      "  11 /Applications/Loadpath.app/Contents/MacOS/Loadpath",
      `  12 ${app}`,
      `  13 ${app}`,
      "  14 /tmp/test/run/sentinel/LoadpathUpdateTest.app/Contents/MacOS/LoadpathUpdateTest",
      `  15 tail -f ${app}`,
    ].join("\n")
    expect(strayCopies(listing, app, new Set([12]))).toEqual([13])
  })

  it("deletes only the test app's folders, never Loadpath's", () => {
    const folders = testAppFolders("/Users/person")
    expect(folders.length).toBeGreaterThan(0)
    for (const path of folders)
      expect(path).toMatch(
        /^\/Users\/person\/Library\/[^/]+\/(LoadpathUpdateTest|dev\.loadpath\.update-test(\.ShipIt|\.plist|\.savedState)?)$/,
      )
  })

  it("removes only its own installer's launchd entry, by its exact label", () => {
    const others = [
      "PID\tStatus\tLabel",
      "-\t0\tdev.loadpath.app.ShipIt",
      "23568\t0\tapplication.dev.loadpath.app.1.2",
      "-\t0\tdev.loadpath.update-test.ShipIt.other",
      "-\t0\tcom.dev.loadpath.update-test.ShipIt",
      "-\t0\tdev.loadpath.update-testXShipIt",
    ]
    expect(leftJob(others.join("\n"))).toBeNull()
    const own = "-\t0\tdev.loadpath.update-test.ShipIt"
    expect(leftJob([...others, own, ""].join("\n"))).toBe("dev.loadpath.update-test.ShipIt")
  })
})
