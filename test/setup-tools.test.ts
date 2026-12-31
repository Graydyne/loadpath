import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"

// The scripts that put CalculiX and Gmsh in a fresh checkout, run against stand-ins for micromamba
// and the tools. CalculiX prints its version and exits 201, which stopped the install on the first
// CI run (2026-12-03) after everything had installed; the stand-in does the same.

const REPO = join(import.meta.dirname, "..")
const CCX = "echo; echo 'This is Version 2.24'; echo; exit 201"
/** What a ccx whose libraries are missing does. */
const BROKEN = "echo 'dyld: Library not loaded: libspooles' >&2; exit 134"

const script = (path: string, body: string) =>
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })

/** A checkout with the scripts and locks, and a PATH whose micromamba installs stand-in tools. */
const checkout = (ccx: string) => {
  const root = tempDir()
  const bin = join(root, "bin")
  mkdirSync(bin)
  cpSync(join(REPO, "scripts"), join(root, "scripts"), { recursive: true })
  cpSync(join(REPO, "packaging", "env"), join(root, "packaging", "env"), { recursive: true })
  script(join(root, "ccx"), ccx)
  script(join(root, "python"), "echo 'gmsh 4.15.2'")
  script(
    join(bin, "micromamba"),
    [
      `echo "$@" >>'${root}/micromamba.log'`,
      "mkdir -p .tools/env/bin",
      `cp '${root}/ccx' '${root}/python' .tools/env/bin/`,
    ].join("\n"),
  )
  script(
    join(root, "scripts", "build-ccx-pastix.sh"),
    [
      "mkdir -p .tools/ccx-pastix/bin .tools/ccx-pastix/share/loadpath-ccx",
      `cp '${root}/ccx' .tools/ccx-pastix/bin/ccx`,
      "shasum -a 256 scripts/pinned-source.sh >.tools/ccx-pastix/share/loadpath-ccx/inputs.sha256",
    ].join("\n"),
  )
  const run = (name: string, ...args: readonly string[]) =>
    spawnSync("bash", [join(root, "scripts", name), ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` },
    })
  return { root, run }
}

describe("scripts/setup-tools.sh", () => {
  it("finishes although ccx -v exits 201, and says what it installed", () => {
    const got = checkout(CCX).run("setup-tools.sh")
    expect(got.stderr).toBe("")
    expect(got.status).toBe(0)
    expect(got.stdout).toContain("CalculiX 2.24 (.tools/env)")
    expect(got.stdout).toContain("gmsh 4.15.2")
  })

  it("goes on to build the PaStiX ccx when asked", () => {
    const { root, run } = checkout(CCX)
    const got = run("setup-tools.sh", "--with-pastix")
    expect(got.status).toBe(0)
    expect(existsSync(join(root, ".tools", "ccx-pastix", "bin", "ccx"))).toBe(true)
    expect(got.stdout).toContain("CalculiX 2.24 (.tools/ccx-pastix)")
  })

  it("installs from this platform's lock file", () => {
    const { root, run } = checkout(CCX)
    run("setup-tools.sh")
    expect(readFileSync(join(root, "micromamba.log"), "utf8")).toMatch(
      /packaging\/env\/(locks\/dev-(osx-arm64|osx-64|linux-64)\.txt|dev\.yml)/,
    )
  })

  it("stops when the installed ccx cannot start, and shows why", () => {
    const got = checkout(BROKEN).run("setup-tools.sh")
    expect(got.status).toBe(1)
    expect(got.stderr).toContain("Library not loaded")
  })
})

describe("scripts/check-tools.sh", () => {
  // A cache restored under the wrong key would test yesterday's solver.
  it("refuses a PaStiX ccx built from other inputs than the checkout's", () => {
    const { root, run } = checkout(CCX)
    run("setup-tools.sh", "--with-pastix")
    expect(run("check-tools.sh").status).toBe(0)
    writeFileSync(join(root, "scripts", "pinned-source.sh"), "# changed\n")
    const got = run("check-tools.sh")
    expect(got.status).toBe(1)
    expect(got.stderr).toContain("built from other inputs")
  })

  it("is the only script or workflow that asks ccx for its version", () => {
    const files = ["scripts", ".github/workflows", ".github/actions/native-tools"].flatMap((dir) =>
      existsSync(join(REPO, dir))
        ? readdirSync(join(REPO, dir))
            .filter((f) => /\.(sh|yml)$/.test(f))
            .map((f) => `${dir}/${f}`)
        : [],
    )
    const askers = files.filter((f) =>
      /^[^#]*\bccx"? -v\b/m.test(readFileSync(join(REPO, f), "utf8")),
    )
    expect(askers).toEqual(["scripts/check-tools.sh"])
  })
})
