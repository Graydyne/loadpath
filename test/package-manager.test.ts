import { execFileSync } from "node:child_process"
import { type Dirent, existsSync, readFileSync, readdirSync, realpathSync } from "node:fs"
import { createRequire } from "node:module"
import { join, relative } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { stripComments } from "./source-scan"

// Bun is the package manager and script runner; Node runs everything. This keeps it that way:
// no pnpm command left in a script or doc, no `bun test` or `bun build` (Bun's own runner and
// bundler, not our scripts), no Bun APIs or Bun shebangs in code, no Next.js pulled in by a fresh
// resolve, one version of each shared dependency (the catalog), and one vitest for the runner and
// @effect/vitest.

const ROOT = join(import.meta.dirname, "..")
const THIS = relative(ROOT, import.meta.filename)
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|jsonc|yml|yaml|md|py|sh|toml)$|^\.prettierignore$/
/** Not ours to scan, and never entered: dependencies, tools, caches and build output. */
const SKIP = new Set([
  ".git",
  ".tools",
  ".local",
  ".loadpath-cache",
  "node_modules",
  "dist",
  "out",
  "coverage",
  "runs",
  "simjeb-data",
])
/** The installers' staging folder, and docs/hero, a standalone npm project outside the workspaces. */
const SKIP_PATHS = new Set(["packaging/build", "docs/hero", ".claude/worktrees"])

/** The repo's text files, relative to the root; skipped folders are pruned, not filtered. */
const textFiles = (dir = ""): string[] => {
  let entries: Dirent[]
  try {
    entries = readdirSync(join(ROOT, dir), { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((e) => {
    const rel = dir === "" ? e.name : `${dir}/${e.name}`
    if (e.isDirectory()) return SKIP.has(e.name) || SKIP_PATHS.has(rel) ? [] : textFiles(rel)
    return e.isFile() && TEXT.test(e.name) ? [rel] : []
  })
}

/** What a file must not say: the old package manager, or Bun's own test runner and bundler. */
const BANNED: readonly (readonly [string, RegExp])[] = [
  ["pnpm", /\bpnpm\b/],
  ["`bun test` (Bun's runner; say `bun run test`)", /\bbun test\b/],
  ["`bun build` (Bun's bundler; say `bun run build`)", /\bbun build\b/],
  ["Bun as the runtime (--bun)", /\s--bun\b/],
]

/** What code must not do: run on Bun instead of Node. Comments may name it. */
const BUN_RUNTIME: readonly (readonly [string, RegExp])[] = [
  ["a Bun API", /\bBun\.[A-Za-z]/],
  ["a Bun module", /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'`]bun(?::[\w/-]+)?["'`]/],
  ["a Bun shebang", /^#!.*\bbun\b/],
]
const CODE = /\.(ts|tsx|js|mjs|cjs)$/

const offences = (file: string, src: string): string[] => {
  const code = CODE.test(file) ? stripComments(src) : null
  return [
    ...BANNED.filter(([, re]) => re.test(src)),
    ...(code === null ? [] : BUN_RUNTIME.filter(([, re]) => re.test(code))),
  ].map(([what]) => `${file}: ${what}`)
}

/** A resolved Next.js in bun.lock: its packages entry, `["next@16.5.1", ...]`. */
const lockHasNext = (lock: string): boolean => /"next@\d/.test(lock)

const json = (file: string): unknown => JSON.parse(readFileSync(join(ROOT, file), "utf8"))

/** A field of a parsed JSON value; undefined when the value is not an object. */
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined

/** An object of strings (a dependency list, the catalog), or a failure naming `what`. */
const stringRecord = (value: unknown, what: string): [string, string][] => {
  if (value === undefined) return []
  if (typeof value !== "object" || value === null) throw new Error(`${what} is not an object`)
  return Object.entries(value).map(([key, item]: [string, unknown]): [string, string] => {
    if (typeof item !== "string") throw new Error(`${what}.${key} is not a string`)
    return [key, item]
  })
}

const WORKSPACES = field(json("package.json"), "workspaces")

const WORKSPACE_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
]

/** The root manifest and each workspace package's, from package.json#workspaces.packages. */
const manifests = (): string[] => {
  const packages: unknown = field(WORKSPACES, "packages")
  if (!Array.isArray(packages)) throw new Error("package.json has no workspaces.packages")
  const globs = packages.map(String)
  const dirs = globs.flatMap((g) =>
    g.endsWith("/*")
      ? readdirSync(join(ROOT, g.slice(0, -2)), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => `${g.slice(0, -2)}/${d.name}`)
      : [g],
  )
  return [
    "package.json",
    ...dirs.map((d) => `${d}/package.json`).filter((f) => existsSync(join(ROOT, f))),
  ]
}

/** Every [manifest, dependency, range] of the root and the workspace packages. */
const dependencies = (): [string, string, string][] =>
  manifests().flatMap((f) => {
    const m = json(f)
    return WORKSPACE_FIELDS.flatMap((key) =>
      stringRecord(field(m, key), `${f} ${key}`).map(([name, range]): [string, string, string] => [
        f,
        name,
        range,
      ]),
    )
  })

describe("the package manager is Bun", () => {
  // Every text file, read once: the scan below is the slow part.
  let texts = new Map<string, string>()
  beforeAll(() => {
    texts = new Map(
      textFiles()
        .filter((f) => f !== THIS)
        .map((f) => [f, readFileSync(join(ROOT, f), "utf8")]),
    )
  })

  it("finds each banned command, and lets the right ones through", () => {
    expect(offences("a.md", "run `pnpm check`")).toEqual(["a.md: pnpm"])
    expect(offences("a.md", "bun test")).toHaveLength(1)
    expect(offences("a.json", '"dev": "bun build && electron ."')).toHaveLength(1)
    expect(offences("a.md", "PnPm in an SVG path")).toEqual([])
    expect(offences("a.json", '"build": "bun --filter \'*\' build"')).toEqual([])
    expect(offences("a.md", "bun run test, bun run build, bun run --cwd apps/web build")).toEqual(
      [],
    )
    expect(offences("a.ts", "const f = Bun.file(path)")).toEqual(["a.ts: a Bun API"])
    expect(offences("a.ts", 'import { Database } from "bun:sqlite"')).toEqual([
      "a.ts: a Bun module",
    ])
    expect(offences("a.mjs", "#!/usr/bin/env bun\nmain()")).toEqual(["a.mjs: a Bun shebang"])
    expect(offences("package.json", '"x": "bun run --bun vite"')).toEqual([
      "package.json: Bun as the runtime (--bun)",
    ])
    expect(offences("a.ts", "// started through Bun.\nconst bun = 1")).toEqual([])
    expect(lockHasNext('"next": ["next@16.5.1", "", {}, "sha512-"],')).toBe(true)
    expect(lockHasNext('"peerDependencies": { "next": ">=13.2.0" },')).toBe(false)
  })

  it("is named in package.json and is the Bun on this machine", () => {
    const pm = field(json("package.json"), "packageManager")
    expect(pm).toMatch(/^bun@\d+\.\d+\.\d+$/)
    const installed = execFileSync("bun", ["--version"], { encoding: "utf8" }).trim()
    expect(`bun@${installed}`, `install Bun ${String(pm).slice(4)}`).toBe(pm)
  })

  it("uses the isolated linker, set explicitly", () => {
    expect(readFileSync(join(ROOT, "bunfig.toml"), "utf8")).toMatch(/^linker = "isolated"$/m)
  })

  it("has bun.lock and no other package manager's files", () => {
    expect(existsSync(join(ROOT, "bun.lock"))).toBe(true)
    for (const f of ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package-lock.json", "yarn.lock"])
      expect(existsSync(join(ROOT, f)), f).toBe(false)
  })

  it("is the only one any script or doc names, and nothing runs on Bun", () => {
    expect(texts.size).toBeGreaterThan(500)
    expect([...texts].flatMap(([f, src]) => offences(f, src))).toEqual([])
  })

  it("resolves no Next.js (geist's optional peer; the font is committed instead)", () => {
    expect(lockHasNext(readFileSync(join(ROOT, "bun.lock"), "utf8"))).toBe(false)
  })

  it("gives the test runner and @effect/vitest the same vitest", () => {
    const fromRoot = createRequire(join(ROOT, "package.json"))
    const runner = realpathSync(fromRoot.resolve("vitest/package.json"))
    const effect = realpathSync(fromRoot.resolve("@effect/vitest/package.json"))
    const theirs = realpathSync(createRequire(effect).resolve("vitest/package.json"))
    expect(theirs).toBe(runner)
  })

  it("links every workspace: dependency to a package in package.json#workspaces", () => {
    const names = new Set(manifests().map((f) => field(json(f), "name")))
    expect(names.size).toBeGreaterThan(10)
    const dangling = dependencies()
      .filter(([, name, range]) => range.startsWith("workspace:") && !names.has(name))
      .map(([f, name]) => `${f}: ${name}`)
    expect(dangling).toEqual([])
  })

  it("keeps each dependency two packages share in the catalog, at one version", () => {
    const catalog = Object.fromEntries(
      stringRecord(field(WORKSPACES, "catalog"), "package.json workspaces.catalog"),
    )
    const external = dependencies().filter(([, , range]) => !range.startsWith("workspace:"))
    const users = Map.groupBy(external, ([, name]) => name)
    const shared = [...users].filter(([, uses]) => new Set(uses.map(([f]) => f)).size > 1)
    expect(shared.length).toBeGreaterThan(5)
    const inline = shared.flatMap(([, uses]) =>
      uses.filter(([, , range]) => range !== "catalog:").map(([f, name]) => `${f}: ${name}`),
    )
    expect(inline, "shared versions belong in package.json#workspaces.catalog").toEqual([])
    const missing = external
      .filter(([, name, range]) => range === "catalog:" && catalog[name] === undefined)
      .map(([f, name]) => `${f}: ${name}`)
    expect(missing).toEqual([])
    const unused = Object.keys(catalog).filter(
      (name) => !external.some(([, n, range]) => n === name && range === "catalog:"),
    )
    expect(unused).toEqual([])
  })
})
