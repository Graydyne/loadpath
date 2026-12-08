/*
 * Prove a tools bundle works on its own:
 *
 *   node packaging/src/verify.ts [--tools <dir>] [--solve] [--static]
 *
 * --tools defaults to this machine's packaging/build/<os>-<arch>/tools; point it at an
 * installed app (Loadpath.app/Contents/Resources/tools) to check what users get.
 *
 * 1. Every file matches tools/manifest.json (size and sha256). Skipped for a signed app, whose
 *    Mach-O files codesign has changed; electron-builder's afterPack hook checks before signing.
 * 2. Every file is covered by a licence in tools/licenses/index.json (licenses.ts), and every
 *    component there has its licence text; the manifest's linear solvers are the platform's row
 *    in solvers.ts. --static stops here: it checks a bundle built for another platform (a
 *    Windows bundle made on a Mac) without running it.
 * 3. ccx, gmsh and Python run with an empty environment (no PATH, no PYTHONHOME, no
 *    DYLD_ or LD_ variables), from a scratch folder: Python imports numpy and gmsh, reads a STEP file
 *    through OpenCASCADE and meshes it.
 * 4. --solve: the repo CLI opens and solves every shipped sample with only the bundled tools
 *    (LOADPATH_* pointing into the bundle, PATH=/usr/bin:/bin), on the default mesh. Its safety
 *    factor and peak von Mises must match the sample's pinned verdict in
 *    benchmarks/sample-verdicts.json within the tolerance stated there; `bun run test` holds the dev
 *    setup to the same pins, so a bundle is compared with what dev gives today, never with a
 *    number typed here. The app must have solved it with the bundle's fastest solver (PaStiX
 *    where solvers.ts ships it), as its own probe found it.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { bundleDir } from "./build.ts"
import { TOOLS, TOOL_NAMES } from "./layout.ts"
import {
  LICENSE_INDEX,
  type LicenseIndex,
  bundleText,
  licenseProblems,
  licenseTextProblems,
} from "./licenses.ts"
import { MANIFEST, type Manifest, checkFiles } from "./manifest.ts"
import { currentOs } from "./os.ts"
import { hostPlatform } from "./platform.ts"
import { bundledSolvers, pastixBundleRefusal } from "./solvers.ts"

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const STEP = join(REPO, "examples", "l-bracket.step")
/** The shipped samples' verdicts, which benchmarks/src/samples.ts decodes and checks in dev. */
const SAMPLE_VERDICTS = join(REPO, "benchmarks", "sample-verdicts.json")

interface SamplePin {
  readonly sample: string
  readonly setup: readonly unknown[]
  readonly safetyFactor: number
  readonly vonMises: number
}
interface SamplePins {
  readonly tolerance: { readonly relative: number; readonly why: string }
  readonly samples: readonly SamplePin[]
}

const os = currentOs()
/** A clean environment: only what the OS needs to start a process. */
const cleanEnv = (): Record<string, string> => os.bareEnv()

interface Check {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
}

const run = (file: string, args: readonly string[], cwd: string, env: Record<string, string>) => {
  const r = spawnSync(file, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 600_000,
    maxBuffer: 64 << 20,
  })
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`, error: r.error }
}

const MESH_SCRIPT = `
import sys, numpy, gmsh
gmsh.initialize(interruptible=False)
gmsh.option.setNumber("General.Terminal", 0)
gmsh.model.occ.importShapes(sys.argv[1])
gmsh.model.occ.synchronize()
gmsh.option.setNumber("Mesh.MeshSizeMax", 5.0)
gmsh.model.mesh.generate(3)
tags = gmsh.model.mesh.getElementsByType(4)[0]
print("ok", gmsh.__version__, numpy.__version__, len(gmsh.model.getEntities(3)), len(tags))
gmsh.finalize()
`

/** The licence check: every bundled file has a licence, every licence its text. */
export const verifyLicenses = (root: string): Check => {
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8")) as Manifest
  if (!existsSync(join(root, LICENSE_INDEX)))
    return { name: "licenses", ok: false, detail: `${LICENSE_INDEX} is missing` }
  const index = JSON.parse(readFileSync(join(root, LICENSE_INDEX), "utf8")) as LicenseIndex
  const problems = [
    ...licenseProblems(manifest, index),
    ...licenseTextProblems(index, bundleText(root)),
  ]
  return {
    name: "licenses",
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `${index.components.length} components cover every file`
        : problems.slice(0, 10).join("; "),
  }
}

/** The bundle ships the solvers its platform's row in solvers.ts promises. */
export const verifySolvers = (manifest: Manifest): Check => {
  const expected = bundledSolvers(manifest.platform).join(", ")
  const actual = (manifest.linearSolvers ?? []).join(", ")
  const refusal = pastixBundleRefusal()
  if (manifest.linearSolvers?.includes("pastix") === true && refusal !== null)
    return { name: "solvers", ok: false, detail: refusal }
  return {
    name: "solvers",
    ok: actual === expected,
    detail:
      actual === expected
        ? `${manifest.platform}: ${actual}`
        : `${manifest.platform} ships ${expected} (packaging/src/solvers.ts), but this bundle has ${actual === "" ? "none recorded" : actual}`,
  }
}

export const verifyTools = (
  root: string,
  options: { readonly hashes: boolean; readonly run: boolean },
): Check[] => {
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8")) as Manifest
  const tool = (rel: string) => join(root, rel)
  const scratch = mkdtempSync(join(tmpdir(), "loadpath-verify-"))
  const checks: Check[] = []
  try {
    if (options.hashes) {
      const problems = checkFiles(root, manifest)
      checks.push({
        name: "manifest",
        ok: problems.length === 0,
        detail:
          problems.length === 0
            ? `${manifest.files.length} files match`
            : problems.slice(0, 10).join("; "),
      })
    }
    checks.push(verifyLicenses(root))
    checks.push(verifySolvers(manifest))
    if (!options.run) return checks
    const env = cleanEnv()
    const ccx = run(tool(manifest.tools.ccx), ["-v"], scratch, env)
    checks.push({
      name: "ccx",
      ok: /Version 2\.24/.test(ccx.out),
      detail:
        ccx.out
          .trim()
          .split("\n")
          .find((l) => l.includes("Version")) ?? ccx.out.slice(0, 300),
    })
    const gmsh = run(tool(manifest.tools.gmsh), ["--version"], scratch, env)
    checks.push({
      name: "gmsh",
      ok: gmsh.out.trim() === manifest.versions.gmsh,
      detail: gmsh.out.trim(),
    })
    const script = join(scratch, "mesh.py")
    writeFileSync(script, MESH_SCRIPT)
    const py = run(tool(manifest.tools.python), ["-I", "-B", script, STEP], scratch, env)
    const line = py.out.split("\n").find((l) => l.startsWith("ok ")) ?? ""
    const [, , , bodies, tets] = line.split(" ")
    checks.push({
      name: "python+gmsh",
      ok: bodies === "1" && Number(tets) > 100,
      detail:
        line === ""
          ? py.out.slice(-600)
          : `gmsh ${line.split(" ")[1]}, numpy ${line.split(" ")[2]}, ${tets} tets`,
    })
    const helpers = tool(manifest.tools.gmshHelpers)
    checks.push({
      name: "helpers",
      ok: ["import_step.py", "mesh_step.py", "common.py"].every((f) =>
        existsSync(join(helpers, f)),
      ),
      detail: helpers,
    })
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  return checks
}

/** One shipped sample, opened, set up and solved by the repo CLI with only the bundle's tools. */
export const solveSample = (root: string, pin: SamplePin, tolerance: number): Check => {
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8")) as Manifest
  const scratch = mkdtempSync(join(tmpdir(), "loadpath-solve-"))
  try {
    const script = [{ cmd: "study.sample", name: pin.sample }, ...pin.setup, { cmd: "study.run" }]
    writeFileSync(join(scratch, "sample.json"), JSON.stringify(script))
    const env = {
      ...cleanEnv(),
      HOME: scratch,
      PATH: os.windows ? "" : "/usr/bin:/bin",
      ...Object.fromEntries(
        TOOL_NAMES.map((name) => [TOOLS[name].envVar, join(root, manifest.tools[name])]),
      ),
    }
    const out = execFileSync(
      process.execPath,
      [
        join(REPO, "apps", "cli", "bin", "loadpath.js"),
        "run",
        join(scratch, "sample.json"),
        "--json",
      ],
      {
        cwd: scratch,
        env,
        encoding: "utf8",
        maxBuffer: 64 << 20,
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
    const parsed = JSON.parse(out) as {
      summary?: {
        peaks?: { safetyFactor?: { min?: number }; vonMises?: { value?: number } }
        run?: { toolchain?: { linearSolver?: string | null } }
      }
    }
    const sf = parsed.summary?.peaks?.safetyFactor?.min
    const vm = parsed.summary?.peaks?.vonMises?.value
    const within = (value: number | undefined, pinned: number) =>
      value !== undefined && Math.abs(value - pinned) <= tolerance * Math.abs(pinned)
    // A small study: the app's solver choice is the fastest solver its probe found in this ccx.
    const solver = parsed.summary?.run?.toolchain?.linearSolver ?? "none"
    const fastest = manifest.linearSolvers[0] ?? "none"
    return {
      name: pin.sample,
      ok: within(sf, pin.safetyFactor) && within(vm, pin.vonMises) && solver === fastest,
      detail:
        `safety factor ${sf?.toFixed(4) ?? "missing"} (pinned ${pin.safetyFactor}), ` +
        `von Mises ${vm?.toFixed(2) ?? "missing"} MPa (pinned ${pin.vonMises}), ` +
        `solved with ${solver} (expected ${fastest})`,
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** Every shipped sample against its pinned verdict. */
export const solveSamples = (root: string): Check[] => {
  const pins = JSON.parse(readFileSync(SAMPLE_VERDICTS, "utf8")) as SamplePins
  return pins.samples.map((pin) => solveSample(root, pin, pins.tolerance.relative))
}

const main = () => {
  const { values } = parseArgs({
    options: {
      tools: { type: "string" },
      solve: { type: "boolean", default: false },
      "skip-hashes": { type: "boolean", default: false },
      static: { type: "boolean", default: false },
    },
  })
  const host = hostPlatform()
  if (values.tools === undefined && host === null) throw new Error("Pass --tools <dir>.")
  const root = values.tools ?? bundleDir(host ?? "osx-arm64")
  const checks = verifyTools(root, { hashes: !values["skip-hashes"], run: !values.static })
  if (values.solve) checks.push(...solveSamples(root))
  for (const c of checks)
    console.warn(`${c.ok ? "pass" : "FAIL"}  ${c.name.padEnd(15)} ${c.detail}`)
  process.exitCode = checks.every((c) => c.ok) ? 0 : 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
