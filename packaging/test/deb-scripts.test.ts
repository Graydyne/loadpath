import { execFileSync } from "node:child_process"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { DEB_COMMAND_LINK, debScripts } from "../src/deb-scripts.ts"

// The .deb puts `loadpath` on PATH. The scripts run as root on the person's machine, so they
// must never replace a loadpath that is not Loadpath's, and must remove only their own link.

const TEMPLATES = {
  afterInstall: "#!/bin/bash\necho upstream-install\n",
  afterRemove: "#!/bin/bash\necho upstream-remove\n",
}

/** A script with its absolute paths moved under `root`, as electron-builder fills it in. */
const sandboxed = (script: string, root: string): string =>
  script
    .replaceAll(DEB_COMMAND_LINK, join(root, "usr/bin/loadpath"))
    .replaceAll("/opt/${sanitizedProductName}", join(root, "opt/Loadpath"))

const run = (script: string, root: string) => {
  const file = join(root, "script.sh")
  writeFileSync(file, sandboxed(script, root))
  return execFileSync("bash", [file], { encoding: "utf8" })
}

const setUp = () => {
  const root = tempDir("loadpath-deb-")
  mkdirSync(join(root, "usr/bin"), { recursive: true })
  mkdirSync(join(root, "opt/Loadpath/resources/cli"), { recursive: true })
  writeFileSync(join(root, "opt/Loadpath/resources/cli/loadpath"), "#!/bin/sh\n")
  return { root, link: join(root, "usr/bin/loadpath") }
}

describe("the .deb's maintainer scripts", () => {
  const scripts = debScripts(TEMPLATES)

  it("keep electron-builder's own steps first", () => {
    expect(scripts.afterInstall.startsWith(TEMPLATES.afterInstall)).toBe(true)
    expect(scripts.afterRemove.startsWith(TEMPLATES.afterRemove)).toBe(true)
  })

  it("link the loadpath command into the app, and remove that link again", () => {
    const { root, link } = setUp()
    expect(run(scripts.afterInstall, root)).toContain("upstream-install")
    expect(readlinkSync(link)).toBe(join(root, "opt/Loadpath/resources/cli/loadpath"))
    run(scripts.afterInstall, root) // a second install changes nothing
    expect(readlinkSync(link)).toBe(join(root, "opt/Loadpath/resources/cli/loadpath"))
    run(scripts.afterRemove, root)
    expect(existsSync(link) || lstatSync(link, { throwIfNoEntry: false }) !== undefined).toBe(false)
  })

  it("leave another program called loadpath alone", () => {
    const { root, link } = setUp()
    writeFileSync(link, "#!/bin/sh\necho someone else's\n")
    run(scripts.afterInstall, root)
    expect(lstatSync(link).isSymbolicLink()).toBe(false)
    run(scripts.afterRemove, root)
    expect(existsSync(link)).toBe(true)
  })
})

// electron-builder's default list leaves out ALSA and GBM, which every desktop has but a clean
// Debian does not: installed there, the app (and its command, which runs the app's executable)
// stopped at "libasound.so.2: cannot open shared object file" (container.ts test-deb found it).
describe("the .deb's dependencies", () => {
  const desktop = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "..", "apps", "desktop", "package.json"), "utf8"),
  ) as { build: { deb: { depends: readonly string[] } } }

  it("name every library the app's executable links that a clean Debian lacks", () => {
    expect(desktop.build.deb.depends).toEqual(
      expect.arrayContaining(["libgtk-3-0", "libnss3", "libgbm1", "libasound2 | libasound2t64"]),
    )
  })
})
