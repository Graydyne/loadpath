import { spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Platform differences live in packaging/src/os.ts only. The repo's oxlint config bans reading the
// platform anywhere else; this proves the ban fires, so deleting the rule fails a test.

const ROOT = join(import.meta.dirname, "..", "..")
const OXLINT = join(ROOT, "node_modules", ".bin", "oxlint")

const lint = (file: string) =>
  spawnSync(OXLINT, ["-c", join(ROOT, ".oxlintrc.json"), "--format", "unix", file], {
    cwd: ROOT,
    encoding: "utf8",
  })

describe("the platform guard", () => {
  it("rejects process.platform and platform imports outside the os module", () => {
    const file = join(mkdtempSync(join(tmpdir(), "loadpath-guard-")), "planted.ts")
    writeFileSync(
      file,
      [
        'import { platform } from "node:os"',
        'import { platform as p } from "node:process"',
        'export const windows = process.platform === "win32"',
        "export const both = platform() + p",
        "",
      ].join("\n"),
    )
    const out = lint(file).stdout
    expect(out.match(/no-restricted-properties/g)).toHaveLength(1)
    expect(out.match(/no-restricted-imports/g)).toHaveLength(2)
  })

  it("lets the os module read it", () => {
    const r = lint(join(ROOT, "packaging", "src", "os.ts"))
    expect(r.stdout).not.toMatch(/no-restricted/)
  })
})
