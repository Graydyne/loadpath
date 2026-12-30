import { describe, expect, it } from "vitest"
import { leftJob, strayCopies, testAppFolders } from "../src/update-test.ts"

// The updater test runs beside the person's own Loadpath: what it kills and what it deletes must
// only ever be the test app's.
describe("the updater test", () => {
  const app = "/tmp/test/run/installed/LoadpathUpdateTest.app/Contents/MacOS/LoadpathUpdateTest"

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
