import { describe, expect, it } from "vitest"
import { RELEASED, releaseSteps } from "../src/release-all.ts"
import { DEB_TEST, SYNC, imageTag, runArgs } from "../src/container.ts"

// One command makes every installer of a release on the Apple-silicon Mac: the Mac's here, the
// Linux and Windows ones in an x86-64 Linux container. Nothing in it publishes.

describe("release-all", () => {
  const steps = releaseSteps(RELEASED, true)

  it("builds the Mac here and the others in the container, the .deb tested on a clean Linux", () => {
    expect(steps.map((s) => s.name)).toEqual([
      "osx-arm64",
      "linux-64",
      "linux-64 clean install",
      "win-64",
    ])
    expect(steps[0]?.argv.join(" ")).toMatch(/release\.ts --platform osx-arm64 --verify --sign$/)
    expect(steps[1]?.argv.join(" ")).toMatch(/container\.ts release --platform linux-64 --verify$/)
    expect(steps[2]?.argv.join(" ")).toMatch(/container\.ts test-deb$/)
    expect(steps[3]?.argv.join(" ")).toMatch(/container\.ts release --platform win-64 --verify$/)
  })

  it("signs only the Mac build, and never publishes", () => {
    expect(steps.filter((s) => s.argv.includes("--sign")).map((s) => s.name)).toEqual(["osx-arm64"])
    expect(releaseSteps(RELEASED, false).some((s) => s.argv.includes("--sign"))).toBe(false)
    expect(steps.some((s) => s.argv.some((a) => a.includes("publish")))).toBe(false)
  })
})

describe("the build container", () => {
  it("is named after its Dockerfile, so a changed one is built again", () => {
    expect(imageTag("FROM a")).toMatch(/^loadpath-release:[0-9a-f]{12}$/)
    expect(imageTag("FROM a")).not.toBe(imageTag("FROM b"))
  })

  it("runs x86-64, the checkout read-only, threads capped, results into packaging/out", () => {
    const args = runArgs({
      image: "loadpath-release:abc",
      name: "loadpath-release-1",
      repo: "/r",
      gitHash: "abc123",
      command: "true",
    })
    expect(args).toEqual(expect.arrayContaining(["--platform", "linux/amd64", "--rm"]))
    expect(args).toContain("/r:/src:ro")
    expect(args).toContain("/r/packaging/out:/work/repo/packaging/out")
    expect(args).toContain("OMP_NUM_THREADS=4")
    expect(args).toContain("LOADPATH_RELEASE_GIT_HASH=abc123")
  })

  // A sample off its pin once stopped the clean-install test before the window and removal ran.
  it("runs every step of the clean install, failing at the end when any failed", () => {
    expect(DEB_TEST).not.toMatch(/set -e/)
    for (const step of ["deb install", "smoke deb", "appimage window", "deb remove"])
      expect(DEB_TEST).toContain(`step "${step}"`)
    expect(DEB_TEST.trim().endsWith("exit $fail")).toBe(true)
  })

  it("copies the checkout without .git or ignored files, then installs for Linux", () => {
    expect(SYNC).toContain("--exclude=/.git")
    expect(SYNC).toContain(":- .gitignore")
    expect(SYNC).toContain("bun install --frozen-lockfile")
  })
})
