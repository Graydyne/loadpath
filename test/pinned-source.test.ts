import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"

const REPO = join(import.meta.dirname, "..")
const NAME = "solver.tar.gz"
const ORIGINAL = "the archive that was checked"
const PIN = createHash("sha256").update(ORIGINAL).digest("hex")

/** A folder holding `content` as the archive, or an empty one. */
const folder = (content?: string): string => {
  const dir = tempDir()
  if (content !== undefined) writeFileSync(join(dir, NAME), content)
  return dir
}

const urlOf = (dir: string) => pathToFileURL(join(dir, NAME)).href

const pinnedSource = (into: string, ...from: readonly string[]) =>
  spawnSync("bash", [join(REPO, "scripts", "pinned-source.sh"), PIN, into, NAME, ...from], {
    encoding: "utf8",
  })

describe("scripts/pinned-source.sh", () => {
  it("takes a verified local copy without downloading", () => {
    const into = folder()
    const got = pinnedSource(into, "--from", folder(ORIGINAL), urlOf(folder("replaced")))
    expect(got.stderr).toBe("")
    expect(got.stdout.trim()).toBe(join(into, NAME))
    expect(readFileSync(join(into, NAME), "utf8")).toBe(ORIGINAL)
  })

  it("passes over a local copy and an address that no longer match, and says so", () => {
    const into = folder("damaged")
    const replaced = urlOf(folder("replaced"))
    const got = pinnedSource(into, replaced, urlOf(folder(ORIGINAL)))
    expect(got.status).toBe(0)
    expect(got.stderr).toContain(`from ${replaced} is not the pinned file`)
    expect(readFileSync(join(into, NAME), "utf8")).toBe(ORIGINAL)
  })

  it("stops when nothing matches, keeps nothing, and says where to put a verified copy", () => {
    const into = join(folder(), "source")
    const got = pinnedSource(into, urlOf(folder("replaced")), urlOf(folder()))
    expect(got.status).toBe(1)
    expect(got.stdout).toBe("")
    expect(got.stderr).toContain("could not be downloaded")
    expect(got.stderr).toContain(`No copy of ${NAME} matches its pin, sha256 ${PIN}`)
    expect(got.stderr).toContain("Do not change the pin")
    expect(got.stderr).toContain(`Put a verified original in ${into}`)
    expect(readdirSync(into)).toEqual([])
  })
})

describe("scripts/build-ccx-pastix.sh", () => {
  // micromamba replaces the whole prefix, and the verified archives an earlier build kept with it.
  it("changes nothing in the last build when it cannot get a verified source", () => {
    const root = tempDir()
    const prefix = join(root, "ccx-pastix")
    const bin = join(root, "bin")
    mkdirSync(join(prefix, "bin"), { recursive: true })
    mkdirSync(bin)
    writeFileSync(join(prefix, "bin", "ccx"), "the last build")
    const called = join(root, "micromamba-ran")
    writeFileSync(join(bin, "micromamba"), `#!/bin/sh\ntouch '${called}'\nexit 1\n`, {
      mode: 0o755,
    })
    writeFileSync(join(bin, "curl"), "#!/bin/sh\nexit 22\n", { mode: 0o755 })
    const got = spawnSync(
      "bash",
      [join(REPO, "scripts", "build-ccx-pastix.sh"), "--prefix", prefix],
      { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` } },
    )
    expect(got.status).not.toBe(0)
    expect(existsSync(called)).toBe(false)
    expect(got.stderr).toContain("matches its pin")
    expect(readFileSync(join(prefix, "bin", "ccx"), "utf8")).toBe("the last build")
  })
})
