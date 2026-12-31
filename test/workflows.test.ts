import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { buildInputs } from "../packaging/src/ccx-build.ts"
import { envLockPath } from "../packaging/src/lock.ts"

// The repository is public, so a stranger can read every workflow and propose changes to what it
// runs. These rules keep that safe, and keep the cached solver the one its inputs make.

const ROOT = join(import.meta.dirname, "..")
const read = (file: string) => readFileSync(join(ROOT, file), "utf8")
const listed = (dir: string) => readdirSync(join(ROOT, dir)).map((f) => `${dir}/${f}`)

const WORKFLOWS = listed(".github/workflows").filter((f) => f.endsWith(".yml"))
const ACTIONS = listed(".github/actions").map((dir) => `${dir}/action.yml`)
const NATIVE_TOOLS = ".github/actions/native-tools/action.yml"

/** Actions named by a tag or branch, which their owner can point at other code at any time. */
const unpinned = (yaml: string): string[] =>
  [...yaml.matchAll(/^\s*(?:- )?uses: (\S+)/gm)]
    .map((m) => m[1] ?? "")
    .filter((uses) => !uses.startsWith("./") && !/@[0-9a-f]{40}$/.test(uses))

/** Values a stranger writes (a title, a branch name, an input), pasted into a script as code. */
const pasted = (yaml: string): string[] =>
  yaml
    .split("\n")
    .filter((line) => /\$\{\{[^}]*\b(github\.(event|head_ref)|inputs)\b/.test(line))
    .map((line) => line.trim())
    // A job's condition, a step's variable and a yes-or-no flag are values, never code.
    .filter((line) => !/^[A-Za-z_-]+: /.test(line) && !/&& '--sign' \|\| ''/.test(line))

describe("GitHub workflows", () => {
  it("finds an unpinned action and a pasted value", () => {
    expect(unpinned("  - uses: actions/checkout@v7\n    uses: ./.github/actions/x")).toEqual([
      "actions/checkout@v7",
    ])
    expect(pasted("  run: |\n    echo ${{ github.event.pull_request.title }}")).toHaveLength(1)
    expect(pasted("  env:\n    TITLE: ${{ github.event.pull_request.title }}")).toEqual([])
  })

  it.each([...WORKFLOWS, ...ACTIONS])("%s names every action by its commit", (file) => {
    expect(unpinned(read(file))).toEqual([])
  })

  it.each([...WORKFLOWS, ...ACTIONS])("%s pastes nothing a stranger writes into a script", (f) => {
    expect(pasted(read(f))).toEqual([])
  })

  it.each(WORKFLOWS)("%s can only read the code", (file) => {
    const yaml = read(file)
    expect(yaml).toMatch(/^permissions:\n {2}contents: read\n\n/m)
    expect(yaml).not.toMatch(/^ +permissions:/m)
    expect(yaml).not.toMatch(/^ *pull_request_target:/m)
    const checkouts = yaml.match(/uses: actions\/checkout@/g)?.length ?? 0
    expect(yaml.match(/persist-credentials: false/g)?.length ?? 0).toBe(checkouts)
  })

  it("keeps the check free of secrets", () => {
    expect(read(".github/workflows/ci.yml")).not.toMatch(/\bsecrets\./)
  })

  // A file missing from the key would restore a solver built before that file changed.
  it("keys the cached tools on everything they are made from", () => {
    const yaml = read(NATIVE_TOOLS)
    const named = [...yaml.matchAll(/'((?:packaging|scripts)\/[^']+)'/g)].map((m) => m[1] ?? "")
    for (const p of ["linux-64", "osx-arm64"] as const) {
      const inputs = [
        envLockPath("dev", p).slice(ROOT.length + 1),
        "scripts/setup-tools.sh",
        "scripts/get-micromamba.sh",
        ...buildInputs(ROOT, p),
      ]
      const covered = (file: string) =>
        named
          .map((n) => n.replace("{0}", p))
          .some((n) => n === file || (n.endsWith("/*.patch") && file.endsWith(".patch")))
      expect(inputs.filter((f) => !covered(f))).toEqual([])
      expect(inputs.filter((f) => !existsSync(join(ROOT, f)))).toEqual([])
    }
  })

  it("installs the same micromamba on the runners and in the Linux build machine", () => {
    const script = read("scripts/get-micromamba.sh")
    const dockerfile = read("packaging/container/Dockerfile")
    const version = /^VERSION=(\S+)$/m.exec(script)?.[1]
    const sha256 = /linux-64\) sha256=([0-9a-f]{64})/.exec(script)?.[1]
    expect(dockerfile).toContain(`ARG MICROMAMBA_VERSION=${version}\n`)
    expect(dockerfile).toContain(`ARG MICROMAMBA_SHA256=${sha256}\n`)
  })
})
