import { spawnSync } from "node:child_process"
import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { resolveTools } from "@loadpath/tools"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

// The helper protocol is UTF-8 JSON on stdin. Python decodes a piped stdin with the locale's
// code page unless told otherwise, which on Windows is cp1252: a part in C:\Users\José\ arrived
// as "JosÃ©" and the import failed with FileNotFound. PYTHONIOENCODING=cp1252 gives this Mac the
// same stdin a Windows machine has.

const { python } = resolveTools()
const HELPERS = join(import.meta.dirname, "..", "python")
const EXAMPLE = join(import.meta.dirname, "..", "..", "..", "examples", "cantilever.step")

describe.skipIf(python === null)("the helper protocol on a Windows code page", () => {
  it("reads a request holding non-ASCII paths as UTF-8", () => {
    const dir = tempDir("loadpath-José-")
    const step = join(dir, "pièce.step")
    copyFileSync(EXAMPLE, step)
    const r = spawnSync(python ?? "", [join(HELPERS, "import_step.py")], {
      cwd: HELPERS,
      input: JSON.stringify({ stepPath: step, workDir: dir }),
      env: { ...process.env, PYTHONIOENCODING: "cp1252", PYTHONDONTWRITEBYTECODE: "1" },
      encoding: "utf8",
      maxBuffer: 64 << 20,
      timeout: 120_000,
    })
    const response = Schema.decodeUnknownSync(
      Schema.Struct({
        ok: Schema.Boolean,
        error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
      }),
    )(JSON.parse(r.stdout))
    expect(response.error?.message).toBeUndefined()
    expect(response.ok).toBe(true)
  }, 120_000)
})
