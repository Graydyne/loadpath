import { describe, expect, it } from "vitest"
import { installOf, samplesDirOf, selfCommand, toolsLookup } from "../src/install.ts"

/*
 * How the CLI knows it runs inside the app: the launcher's two variables
 * (packaging/src/cli-launcher.ts). Without both it is a source run, by Node and the script.
 */

const SOURCE = { node: "/usr/local/bin/node", script: "/src/loadpath/apps/cli/bin/loadpath.js" }
const RESOURCES = "/Applications/Loadpath.app/Contents/Resources"

describe("installOf", () => {
  it("is a source run without the launcher's variables", () => {
    expect(installOf({}, "/w", SOURCE)).toEqual({ kind: "source", ...SOURCE })
    expect(selfCommand(installOf({}, "/w", SOURCE))).toEqual({
      command: SOURCE.node,
      args: [SOURCE.script],
    })
    // One variable alone is not the launcher (it sets both): never half an app.
    expect(installOf({ LOADPATH_APP_RESOURCES: RESOURCES }, "/w", SOURCE).kind).toBe("source")
    expect(installOf({ LOADPATH_APP_COMMAND: "/x/loadpath" }, "/w", SOURCE).kind).toBe("source")
  })

  it("is the app's when the launcher started it, with the command made absolute", () => {
    const install = installOf(
      { LOADPATH_APP_RESOURCES: RESOURCES, LOADPATH_APP_COMMAND: "./loadpath" },
      "/Users/maya/bin",
      SOURCE,
    )
    expect(install).toEqual({
      kind: "app",
      resources: RESOURCES,
      command: "/Users/maya/bin/loadpath",
    })
    expect(selfCommand(install)).toEqual({ command: "/Users/maya/bin/loadpath", args: [] })
  })

  it("looks for the native tools and samples inside the app", () => {
    const install = installOf(
      { LOADPATH_APP_RESOURCES: RESOURCES, LOADPATH_APP_COMMAND: "/x/loadpath" },
      "/",
      SOURCE,
    )
    expect(toolsLookup(install).prefix).toBe(`${RESOURCES}/tools`)
    expect(samplesDirOf(install)).toBe(`${RESOURCES}/samples`)
    const source = installOf({}, "/", SOURCE)
    expect(toolsLookup(source).prefix).toBeNull()
    expect(samplesDirOf(source)).toBeUndefined()
  })
})
