import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { checkoutAt, findCheckout, nodeLookup, resolveTools, toolsCheckout } from "../src/index.ts"

/*
 * The tools bundle is untracked, so only the main checkout has `.tools`. A linked git worktree
 * (an agent's lane) runs the main checkout's tools and its own mesher helpers, with no symlink.
 */

// Real paths: git writes them into the worktree's `.git` file, and macOS's temp folder is a link.
const scratch = realpathSync(tempDir("loadpath-worktree-"))

/** git with no GIT_* variables from the caller and no user config that could sign or prompt. */
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
    {
      cwd,
      stdio: "ignore",
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
    },
  )

const executable = (path: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, "#!/bin/sh\n")
  chmodSync(path, 0o755)
}

// The main checkout, and a worktree beside it (not inside it, so walking up cannot find `.tools`).
const main = join(scratch, "main")
const lane = join(scratch, "lane")
mkdirSync(main)
git(main, "init", "-q")
git(main, "commit", "-q", "--allow-empty", "-m", "init")
git(main, "worktree", "add", "-q", "--detach", lane)
const mainCcx = join(main, ".tools", "env", "bin", "ccx")
executable(mainCcx)
const laneHelpers = join(lane, "packages", "mesher-gmsh", "python")
mkdirSync(join(main, "packages", "mesher-gmsh", "python"), { recursive: true })
mkdirSync(laneHelpers, { recursive: true })

describe("in a linked git worktree", () => {
  it("runs the main checkout's .tools and the worktree's own helpers", () => {
    const found = resolveTools({ ...nodeLookup({ root: lane }), env: {} })
    expect(found.ccx).toBe(mainCcx)
    expect(found.gmshHelpers).toBe(laneHelpers)
  })

  it("is found from inside the worktree, as the bench and the CLI look", () => {
    const tools = join(main, ".tools")
    expect(findCheckout([join(laneHelpers, "..")])).toEqual({ repo: lane, tools })
    expect(checkoutAt(main)).toEqual({ repo: main, tools })
    expect(checkoutAt(scratch)).toBeNull()
  })
})

describe("this checkout", () => {
  it("runs its own .tools, else its main worktree's", () => {
    const repo = join(import.meta.dirname, "..", "..", "..")
    const common = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      {
        cwd: repo,
        encoding: "utf8",
      },
    ).trim()
    const own = join(repo, ".tools")
    const tools = existsSync(own) ? own : join(dirname(common), ".tools")
    expect(toolsCheckout({})).toEqual({ repo, tools })
  })
})
