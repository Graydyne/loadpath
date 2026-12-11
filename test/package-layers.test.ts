import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// The workspace packages import one way: down. A package imports only packages in a lower layer
// (its tests and scripts may also import one in its own layer), and only packages its
// package.json declares. docs/ARCHITECTURE.md "Package layers" gives the order in words; this
// table is the one the build holds to. A new package fails here until it has a layer.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
const SKIP = /(?:^|\/)(?:node_modules|dist|out|build|coverage)(?:\/|$)/

/** Each package's layer, bottom (0) to top. */
const LAYERS: Readonly<Record<string, number>> = {
  // Foundations: the shared vocabulary, temp folders and the brand marks. They import nothing.
  "@loadpath/contracts": 0,
  "@loadpath/temp": 0,
  "@loadpath/brand": 0,
  // The platform: paths, processes and the bundled tools' licences (packaging/src/os.ts), which
  // @loadpath/tools re-exports. Its installer scripts drive the built app as a process.
  "@loadpath/packaging": 1,
  // Pure helpers over contracts, and the native tool lookup.
  "@loadpath/tools": 2,
  "@loadpath/text": 2,
  "@loadpath/viewport": 2,
  // The model and the adapters.
  "@loadpath/study": 3,
  "@loadpath/mesher-gmsh": 3,
  "@loadpath/solver-calculix": 3,
  "@loadpath/report": 4,
  "@loadpath/session-core": 5,
  "@loadpath/server": 6,
  // The clients over the session.
  "@loadpath/mcp": 7,
  "@loadpath/web": 7,
  "@loadpath/cli": 8,
  "@loadpath/desktop": 9,
  // The suites that drive the whole stack.
  "@loadpath/benchmarks": 10,
  "@loadpath/evals": 10,
}

/**
 * Packages whose production code may import a workspace package listed in devDependencies, and
 * why. Everyone else lists what `src/` imports under `dependencies`.
 */
const DEV_LISTED: Readonly<Record<string, string>> = {
  "@loadpath/desktop":
    "the build bundles every workspace package into out/; listed under dependencies, electron-builder would copy them into the app again",
}

/**
 * Imports by path into another package that break the rules above, each with its reason. A test
 * may borrow another package's fixtures by path (they are no package's exports) under the same
 * rules as importing that package; production code imports packages, never paths.
 */
const PATH_EXCEPTIONS: readonly {
  readonly file: string
  readonly target: string
  readonly why: string
}[] = [
  {
    file: "apps/server/src/version.ts",
    target: "apps/desktop/package.json",
    why: "reads the app's version from the desktop package.json, the one place a release bumps it and electron-builder reads it; a JSON file, not code, inlined at build time",
  },
]

interface Workspace {
  readonly name: string
  readonly dir: string
  readonly dependencies: ReadonlySet<string>
  readonly devDependencies: ReadonlySet<string>
}

const keysOf = (value: unknown): ReadonlySet<string> =>
  new Set(typeof value === "object" && value !== null ? Object.keys(value) : [])

const readJson = (file: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"))
  if (typeof parsed !== "object" || parsed === null) throw new Error(`${file} is not an object`)
  return { ...parsed }
}

/** The workspace packages, from the root package.json's `workspaces.packages`. */
const workspaces = (): Workspace[] => {
  const root = readJson(join(ROOT, "package.json"))
  const globs: unknown = Reflect.get(Object(root["workspaces"]), "packages")
  if (!Array.isArray(globs)) throw new Error("package.json has no workspaces.packages")
  return globs
    .map(String)
    .flatMap((g) =>
      g.endsWith("/*")
        ? readdirSync(join(ROOT, g.slice(0, -2)), { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => `${g.slice(0, -2)}/${d.name}`)
        : [g],
    )
    .filter((dir) => existsSync(join(ROOT, dir, "package.json")))
    .map((dir) => {
      const m = readJson(join(ROOT, dir, "package.json"))
      return {
        name: String(m["name"]),
        dir,
        dependencies: new Set([...keysOf(m["dependencies"]), ...keysOf(m["peerDependencies"])]),
        devDependencies: keysOf(m["devDependencies"]),
      }
    })
}

const IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`](@loadpath\/[\w-]+|\.{1,2}\/[^"'`]*)["'`]/g

/** The workspace packages and relative paths a file imports, from its code (comments skipped). */
export const importsOf = (src: string): string[] =>
  [...stripComments(src).matchAll(IMPORT)].map((m) => m[1] ?? "")

/** Production code: what ships, as against tests, scripts and benchmarks of the package itself. */
const isProduction = (rel: string): boolean => /^(?:src|bin)\//.test(rel)

/** Each import in `ws` that breaks the layers or is not declared, as "file: what". */
export const layerProblems = (
  ws: Workspace,
  files: readonly { readonly rel: string; readonly src: string }[],
  all: readonly Workspace[],
): string[] => {
  const own = LAYERS[ws.name]
  if (own === undefined) return [`${ws.dir}/package.json: ${ws.name} has no layer in LAYERS`]
  const home = resolve(ROOT, ws.dir)
  /** The package a relative import lands in, when it leaves this one. */
  const landsIn = (rel: string, spec: string): { ws: Workspace; target: string } | null => {
    const target = resolve(home, dirname(rel), spec)
    if (target.startsWith(`${home}/`)) return null
    const other = all.find((w) => target.startsWith(`${resolve(ROOT, w.dir)}/`))
    return other === undefined ? null : { ws: other, target: relative(ROOT, target) }
  }
  return files.flatMap(({ rel, src }) => {
    const where = `${ws.dir}/${rel}`
    const production = isProduction(rel)
    return importsOf(src).flatMap((written): string[] => {
      let spec = written
      if (written.startsWith(".")) {
        const landed = landsIn(rel, written)
        if (landed === null) return []
        if (PATH_EXCEPTIONS.some((e) => e.file === where && e.target === landed.target)) return []
        if (production)
          return [`${where}: reaches into ${landed.ws.dir} by path; import ${landed.ws.name}`]
        spec = landed.ws.name
      }
      if (spec === ws.name) return []
      const layer = LAYERS[spec]
      if (layer === undefined) return [`${where}: imports ${spec}, which has no layer`]
      const out: string[] = []
      if (production ? layer >= own : layer > own)
        out.push(
          `${where}: ${ws.name} (layer ${own}) imports ${spec} (layer ${layer}), which is ${layer === own ? "beside" : "above"} it`,
        )
      const declared =
        ws.dependencies.has(spec) ||
        (ws.devDependencies.has(spec) && (!production || DEV_LISTED[ws.name] !== undefined))
      if (!declared)
        out.push(
          `${where}: imports ${spec}, which ${ws.name}'s package.json does not list${production && ws.devDependencies.has(spec) ? " under dependencies" : ""}`,
        )
      return out
    })
  })
}

const filesOf = (dir: string): { rel: string; src: string }[] =>
  walk(join(ROOT, dir))
    .map((f) => relative(join(ROOT, dir), f))
    .filter((rel) => CODE.test(rel) && !SKIP.test(rel))
    .map((rel) => ({ rel, src: readFileSync(join(ROOT, dir, rel), "utf8") }))

/** A workspace for the examples below. */
const fake = (name: string, deps: string[] = [], dev: string[] = []): Workspace => ({
  name,
  dir: `packages/${name.replace("@loadpath/", "")}`,
  dependencies: new Set(deps),
  devDependencies: new Set(dev),
})

describe("the workspace packages import down the layers", () => {
  it("refuses an import up the layers, beside in production, or undeclared", () => {
    const study = fake("@loadpath/study", ["@loadpath/contracts", "@loadpath/server"])
    const all = [study]
    expect(
      layerProblems(study, [{ rel: "src/a.ts", src: 'import { x } from "@loadpath/server"' }], all),
    ).toEqual([
      "packages/study/src/a.ts: @loadpath/study (layer 3) imports @loadpath/server (layer 6), which is above it",
    ])
    expect(
      layerProblems(study, [{ rel: "src/a.ts", src: 'import "@loadpath/mesher-gmsh"' }], all),
    ).toHaveLength(2)
    expect(
      layerProblems(
        study,
        [{ rel: "src/a.ts", src: 'export { x } from "@loadpath/contracts"\n// "@loadpath/web"' }],
        all,
      ),
    ).toEqual([])
  })

  it("lets tests use a dev dependency in their own layer, and production only real dependencies", () => {
    const solver = fake(
      "@loadpath/solver-calculix",
      ["@loadpath/contracts"],
      ["@loadpath/mesher-gmsh"],
    )
    const test = { rel: "test/a.test.ts", src: 'await import("@loadpath/mesher-gmsh")' }
    expect(layerProblems(solver, [test], [solver])).toEqual([])
    const src = { rel: "src/a.ts", src: test.src }
    expect(layerProblems(solver, [src], [solver])).toHaveLength(2)
  })

  it("refuses a path into another package from production, and judges a test's as an import", () => {
    const study = fake("@loadpath/study", [], ["@loadpath/contracts"])
    const contracts = fake("@loadpath/contracts")
    const server = fake("@loadpath/server")
    const spec = 'import { x } from "../../contracts/test/fixture"'
    expect(layerProblems(study, [{ rel: "src/a.ts", src: spec }], [study, contracts])).toEqual([
      "packages/study/src/a.ts: reaches into packages/contracts by path; import @loadpath/contracts",
    ])
    expect(layerProblems(study, [{ rel: "test/a.ts", src: spec }], [study, contracts])).toEqual([])
    const up = { rel: "test/a.ts", src: 'import { x } from "../../server/test/helpers"' }
    expect(layerProblems(study, [up], [study, server])).toHaveLength(2)
  })

  it("has no path exception left that the code no longer has", () => {
    const stale = PATH_EXCEPTIONS.filter((e) => {
      const file = join(ROOT, e.file)
      return (
        !existsSync(file) ||
        !importsOf(readFileSync(file, "utf8")).some(
          (spec) => resolve(dirname(file), spec) === join(ROOT, e.target),
        )
      )
    })
    expect(stale).toEqual([])
  })

  it("holds for every workspace package", () => {
    const all = workspaces()
    expect(all.map((w) => w.name).toSorted()).toEqual(Object.keys(LAYERS).toSorted())
    expect(all.flatMap((w) => layerProblems(w, filesOf(w.dir), all))).toEqual([])
  })
})
