import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// Changes made from the command line were credited to the OS account ("set by tylergibbs") in
// study files, check text and reports: a personal name in files people share, and wrong when an
// agent ran the command. Nothing reads the account name to credit anyone. The lint config refuses
// `userInfo` from node:os (.oxlintrc.json); this scan refuses the environment's copies of the name,
// USER, LOGNAME and USERNAME. A change from the command line is credited to the name given, else
// "command line" (apps/cli/src/cli.ts defaultAuthor); an MCP agent's to its client's name.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
const DIRS = ["apps", "packages", "packaging", "benchmarks", "evals", "scripts", "test"]

/** The files that may read the account name, and why: never to credit a change. */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  ["apps/server/src/privacy.ts", "reads the name only to redact it from a draft issue"],
  ["packaging/src/os.ts", "names the Windows account to icacls, to set a file's access"],
])

const ACCOUNT =
  /\benv(?:\.(?:USER|LOGNAME|USERNAME)\b|\[\s*["'`](?:USER|LOGNAME|USERNAME)["'`]\s*\])/g

/** Each read of the account name from the environment in `src`, as `file:line`. */
export const accountReads = (file: string, src: string): string[] => {
  const code = stripComments(src)
  return [...code.matchAll(ACCOUNT)].map(
    (m) => `${file}:${code.slice(0, m.index).split("\n").length}: ${m[0]}`,
  )
}

describe("nothing credits a change to the OS account", () => {
  it("finds the account name read from the environment, and not in a comment", () => {
    expect(accountReads("a.ts", 'name ?? process.env["USER"]')).toEqual(['a.ts:1: env["USER"]'])
    expect(accountReads("a.ts", "\nconst who = process.env.LOGNAME")).toEqual([
      "a.ts:2: env.LOGNAME",
    ])
    expect(accountReads("a.ts", "const u = env['USERNAME']")).toEqual(["a.ts:1: env['USERNAME']"])
    expect(accountReads("a.ts", "// process.env.USER is the account name")).toEqual([])
    expect(accountReads("a.ts", 'spawn(bin, { env: { USER: "x" } })')).toEqual([])
    expect(accountReads("a.ts", 'env["USERPROFILE"]')).toEqual([])
  })

  it("is how every file outside the allowed ones reads the environment", () => {
    const files = DIRS.flatMap((dir) => walk(join(ROOT, dir)))
      .filter((f) => CODE.test(f))
      .map((f) => relative(ROOT, f))
      .filter((f) => !ALLOWED.has(f) && f !== "test/no-os-author.test.ts")
    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap((f) => accountReads(f, readFileSync(join(ROOT, f), "utf8")))).toEqual([])
  })
})
