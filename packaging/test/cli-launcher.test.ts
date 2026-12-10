import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { APP_EXECUTABLE, CLI_DIR, CLI_SCRIPT, launcherFor } from "../src/cli-launcher.ts"

/*
 * The `loadpath` launcher a packaged app ships, run for real against a scratch app whose
 * "executable" prints what it was given, and the app's electron-builder config that ships it.
 */

const NAMES = { productFilename: "Loadpath", executableName: "loadpath-desktop" }

/** A scratch app with the launcher and a stand-in executable; returns its resources folder. */
const scratchApp = (root: string, os: "darwin" | "linux"): string => {
  const resources =
    os === "darwin" ? join(root, "Loadpath.app", "Contents", "Resources") : join(root, "resources")
  const exe =
    os === "darwin"
      ? join(root, "Loadpath.app", "Contents", "MacOS", "Loadpath")
      : join(root, "loadpath-desktop")
  mkdirSync(join(exe, ".."), { recursive: true })
  writeFileSync(
    exe,
    '#!/bin/sh\nprintf "%s\\n" "$ELECTRON_RUN_AS_NODE" "$LOADPATH_APP_RESOURCES" "$LOADPATH_APP_COMMAND" "$@"\n',
    { mode: 0o755 },
  )
  const launcher = launcherFor(os, NAMES)
  mkdirSync(join(resources, CLI_DIR), { recursive: true })
  writeFileSync(join(resources, CLI_DIR, launcher.name), launcher.text, { mode: launcher.mode })
  return realpathSync(resources)
}

const run = (command: string, args: readonly string[]) => {
  const r = spawnSync(command, args, { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } })
  return { code: r.status, lines: r.stdout.split("\n").slice(0, -1), stderr: r.stderr }
}

describe("the launcher", () => {
  it.each(["darwin", "linux"] as const)(
    "runs the bundled CLI with the %s app's executable as Node, through a link on PATH",
    (os) => {
      const root = tempDir("loadpath-launcher-")
      const resources = scratchApp(join(root, "Applications"), os)
      const bin = join(root, "home", ".local", "bin")
      mkdirSync(bin, { recursive: true })
      // The link the menu makes: absolute, to the launcher inside the app.
      symlinkSync(join(resources, CLI_DIR, "loadpath"), join(bin, "loadpath"))
      const r = run(join(bin, "loadpath"), ["mcp", "setup", "a b"])
      expect(r.stderr).toBe("")
      expect(r.lines).toEqual([
        "1",
        resources,
        join(bin, "loadpath"),
        join(resources, CLI_DIR, CLI_SCRIPT),
        "mcp",
        "setup",
        "a b",
      ])
    },
  )

  it("follows a chain of relative links", () => {
    const root = tempDir("loadpath-launcher-")
    const resources = scratchApp(join(root, "My Apps"), "darwin")
    symlinkSync(
      join("My Apps", "Loadpath.app", "Contents", "Resources", "cli", "loadpath"),
      join(root, "one"),
    )
    mkdirSync(join(root, "bin"))
    symlinkSync(join("..", "one"), join(root, "bin", "loadpath"))
    const r = run(join(root, "bin", "loadpath"), ["--version"])
    expect(r.lines.slice(1, 2)).toEqual([resources])
    expect(r.lines.at(-1)).toBe("--version")
  })

  it("is a batch file on Windows, beside the app's .exe", () => {
    const launcher = launcherFor("win32", NAMES)
    expect(launcher.name).toBe("loadpath.cmd")
    expect(launcher.text).toContain('"%~dp0..\\..\\Loadpath.exe" "%~dp0lib\\loadpath.mjs" %*')
    expect(launcher.text).toContain('set "ELECTRON_RUN_AS_NODE=1"')
  })
})

interface BuildConfig {
  readonly files: readonly string[]
  readonly extraResources: readonly { readonly from: string; readonly to: string }[]
  readonly electronFuses?: { readonly runAsNode?: boolean }
  readonly mac: { readonly hardenedRuntime: boolean }
  readonly productName: string
  readonly linux: { readonly executableName?: string }
}

const desktop = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "apps", "desktop", "package.json"), "utf8"),
) as { readonly build: BuildConfig }

// The launcher, `loadpath mcp` opening the app, and the .deb's link all name the executable: the
// build config is what names it.
it("names the app's executables as the build config does", () => {
  expect(desktop.build.productName).toBe(APP_EXECUTABLE.productFilename)
  expect(desktop.build.linux.executableName).toBe(APP_EXECUTABLE.executableName)
  expect(APP_EXECUTABLE.executableName).not.toBe("loadpath")
})

describe("the app's build config", () => {
  it("ships the command as a plain resource, outside the asar archive", () => {
    expect(desktop.build.files).toContain(`!out/${CLI_DIR}/**`)
    expect(desktop.build.extraResources).toContainEqual(
      expect.objectContaining({ from: `out/${CLI_DIR}`, to: CLI_DIR }),
    )
  })

  // The launcher needs ELECTRON_RUN_AS_NODE; turning the fuse off would leave the command dead.
  it("keeps the runAsNode fuse on, under the hardened runtime", () => {
    expect(desktop.build.electronFuses?.runAsNode).not.toBe(false)
    expect(desktop.build.mac.hardenedRuntime).toBe(true)
  })
})
