import { lstatSync, mkdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import {
  adminLinkScript,
  installLink,
  installLinkAsAdmin,
  linkState,
  onPath,
  outcomeMessage,
  pathFromShell,
  transientLocation,
} from "../src/command-link.ts"

/*
 * Loadpath › Install Command Line Tool, in temporary folders only: a scratch "bin" folder stands
 * for ~/.local/bin, and a scratch app holds the launcher. Never a real PATH folder.
 */

/** An app at `<root>/<name>.app` with its launcher; returns the launcher's path. */
const appIn = (root: string, name = "Loadpath"): string => {
  const cli = join(root, `${name}.app`, "Contents", "Resources", "cli")
  mkdirSync(cli, { recursive: true })
  const launcher = join(cli, "loadpath")
  writeFileSync(launcher, "#!/bin/sh\n", { mode: 0o755 })
  return launcher
}

describe("installLink", () => {
  it("creates the folder and the link, then changes nothing the second time", () => {
    const root = tempDir("loadpath-link-")
    const launcher = appIn(join(root, "Applications"))
    const bin = join(root, "home", ".local", "bin")
    expect(installLink(bin, launcher)).toEqual({ kind: "created", link: join(bin, "loadpath") })
    expect(readlinkSync(join(bin, "loadpath"))).toBe(launcher)
    expect(installLink(bin, launcher)).toEqual({ kind: "unchanged", link: join(bin, "loadpath") })
  })

  it("repoints a link to the app's old place, gone or not", () => {
    const root = tempDir("loadpath-link-")
    const old = join(root, "Downloads", "Loadpath.app", "Contents", "Resources", "cli", "loadpath")
    const launcher = appIn(join(root, "Applications"))
    const bin = join(root, "bin")
    mkdirSync(bin)
    symlinkSync(old, join(bin, "loadpath"))
    expect(linkState(join(bin, "loadpath"), launcher)).toEqual({ kind: "stale", target: old })
    expect(installLink(bin, launcher)).toEqual({
      kind: "repointed",
      link: join(bin, "loadpath"),
      previous: old,
    })
    expect(readlinkSync(join(bin, "loadpath"))).toBe(launcher)
  })

  it("repoints a link to another copy of Loadpath that still exists", () => {
    const root = tempDir("loadpath-link-")
    const other = appIn(join(root, "Desktop"))
    const launcher = appIn(join(root, "Applications"))
    const bin = join(root, "bin")
    mkdirSync(bin)
    symlinkSync(other, join(bin, "loadpath"))
    expect(installLink(bin, launcher).kind).toBe("repointed")
    expect(readlinkSync(join(bin, "loadpath"))).toBe(launcher)
  })

  it("leaves alone a loadpath that is not Loadpath's app link", () => {
    const root = tempDir("loadpath-link-")
    const launcher = appIn(join(root, "Applications"))
    const bin = join(root, "bin")
    mkdirSync(bin)
    // A source checkout's own command, linked by hand.
    const checkout = join(root, "src", "loadpath", "apps", "cli", "bin", "loadpath.js")
    symlinkSync(checkout, join(bin, "loadpath"))
    const outcome = installLink(bin, launcher)
    expect(outcome.kind).toBe("refused")
    expect(outcome.kind === "refused" && outcome.why).toContain(`a link to ${checkout}`)
    expect(readlinkSync(join(bin, "loadpath"))).toBe(checkout)

    const other = join(root, "other")
    mkdirSync(other)
    writeFileSync(join(other, "loadpath"), "#!/bin/sh\necho mine\n")
    expect(installLink(other, launcher).kind).toBe("refused")
    expect(lstatSync(join(other, "loadpath")).isFile()).toBe(true)
  })

  it("counts a link through another path to the same launcher as current", () => {
    const root = tempDir("loadpath-link-")
    const launcher = appIn(join(root, "Applications"))
    symlinkSync(join(root, "Applications"), join(root, "Apps"))
    const bin = join(root, "bin")
    mkdirSync(bin)
    symlinkSync(
      join(root, "Apps", "Loadpath.app", "Contents", "Resources", "cli", "loadpath"),
      join(bin, "loadpath"),
    )
    expect(installLink(bin, launcher).kind).toBe("unchanged")
  })
})

describe("installLinkAsAdmin", () => {
  it("writes directly where it may, without asking for a password", async () => {
    const root = tempDir("loadpath-link-")
    const launcher = appIn(join(root, "Applications"))
    const asked: string[] = []
    const outcome = await installLinkAsAdmin(join(root, "usr-local-bin"), launcher, (s) => {
      asked.push(s)
      return Promise.resolve("done")
    })
    expect(outcome?.kind).toBe("created")
    expect(asked).toEqual([])
  })

  it("asks for the password where it may not, and reports a cancel as nothing done", async () => {
    const root = tempDir("loadpath-link-")
    const launcher = appIn(join(root, "Applications"))
    const locked = join(root, "locked")
    mkdirSync(locked, { mode: 0o555 })
    const dir = join(locked, "bin")
    const asked: string[] = []
    const outcome = await installLinkAsAdmin(dir, launcher, (s) => {
      asked.push(s)
      return Promise.resolve("cancelled")
    })
    expect(outcome).toBeNull()
    expect(asked).toEqual([adminLinkScript(dir, launcher)])
  })

  it("quotes paths for the shell inside AppleScript", () => {
    const script = adminLinkScript("/usr/local/bin", `/Apps/It's "Loadpath".app/x/cli/loadpath`)
    expect(script).toBe(
      `do shell script "/bin/mkdir -p '/usr/local/bin' && /bin/ln -sfn '/Apps/It'\\\\''s \\"Loadpath\\".app/x/cli/loadpath' '/usr/local/bin/loadpath'" with administrator privileges`,
    )
  })
})

describe("where the app runs from", () => {
  it("refuses a translocated copy, a disk image and an AppImage, and accepts Applications", () => {
    const env = {}
    expect(
      transientLocation(
        "/private/var/folders/x/AppTranslocation/ABC/d/Loadpath.app/Contents/Resources",
        env,
      ),
    ).toContain("temporary copy")
    expect(
      transientLocation("/Volumes/Loadpath 0.1.2/Loadpath.app/Contents/Resources", env),
    ).toContain("disk image")
    expect(
      transientLocation("/tmp/.mount_x/resources", { APPIMAGE: "/a/Loadpath.AppImage" }),
    ).toContain("AppImage")
    expect(transientLocation("/Applications/Loadpath.app/Contents/Resources", env)).toBeNull()
  })

  // The portable .exe unpacks the app into a new temporary folder at every start.
  it("refuses the portable Windows app, and accepts the installed one", () => {
    const portable = {
      PORTABLE_EXECUTABLE_DIR: "C:\\Users\\maya\\Downloads",
      PORTABLE_EXECUTABLE_FILE: "C:\\Users\\maya\\Downloads\\Loadpath-0.1.8-x64-portable.exe",
    }
    expect(
      transientLocation("C:\\Users\\maya\\AppData\\Local\\Temp\\2abc\\resources", portable),
    ).toContain("installer")
    expect(
      transientLocation("C:\\Users\\maya\\AppData\\Local\\Programs\\Loadpath\\resources", {}),
    ).toBeNull()
  })
})

describe("telling the person what was done", () => {
  it("reads PATH past what a login shell prints when it starts", () => {
    expect(pathFromShell("Welcome!\n\n<<loadpath-path>>/usr/bin:/Users/maya/.local/bin\n")).toBe(
      "/usr/bin:/Users/maya/.local/bin",
    )
    expect(pathFromShell("")).toBeNull()
    expect(onPath("/Users/maya/.local/bin", "/usr/bin:/Users/maya/.local/bin/")).toBe(true)
    expect(onPath("/Users/maya/.local/bin", "/usr/bin")).toBe(false)
    expect(onPath("/Users/maya/.local/bin", null)).toBeNull()
  })

  const context = { app: "/Applications/Loadpath.app", home: "/Users/maya" }
  const link = "/Users/maya/.local/bin/loadpath"

  it("says where the link is, and how to put its folder on PATH when it is not", () => {
    const said = outcomeMessage({ kind: "created", link }, { ...context, onPath: false })
    expect(said.message).toBe("The loadpath command is installed.")
    expect(said.detail).toContain(
      "~/.local/bin/loadpath now runs the command inside /Applications/Loadpath.app.",
    )
    expect(said.detail).toContain("~/.local/bin is not on your PATH yet")
    expect(said.detail).toContain('export PATH="$HOME/.local/bin:$PATH"')
    expect(said.detail).toContain("loadpath mcp setup claude")
    const onIt = outcomeMessage({ kind: "created", link }, { ...context, onPath: true })
    expect(onIt.detail).not.toContain("export PATH")
  })

  it("names the old place of a repaired link, and says when nothing changed", () => {
    const old = "/Users/maya/Downloads/Loadpath.app/Contents/Resources/cli/loadpath"
    const repaired = outcomeMessage(
      { kind: "repointed", link, previous: old },
      { ...context, onPath: true },
    )
    expect(repaired.message).toBe("The loadpath command is repaired.")
    expect(repaired.detail).toContain(`pointed at ${old}`)
    expect(outcomeMessage({ kind: "unchanged", link }, { ...context, onPath: true }).message).toBe(
      "The loadpath command is already installed.",
    )
  })
})
