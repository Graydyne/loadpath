import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { DeveloperIdName, MacSigning } from "../src/signing.ts"
import { builderFeedArgs, builderPassThrough, chooseFeed } from "../src/update-feed.ts"

// An installed app updates only from the feed its build carried. These hold the build to: a
// signed release points at Graydyne/loadpath's GitHub releases, an unsigned build at nothing,
// and no build ever publishes.
const unsigned: MacSigning = { kind: "unsigned" }
const signed: MacSigning = {
  kind: "developer-id",
  identity: "Jane Doe (ABCDE12345)" as DeveloperIdName,
  notarize: null,
}
const desktop = join(import.meta.dirname, "..", "..", "apps", "desktop")

describe("the update feed", () => {
  it("is GitHub releases of Graydyne/loadpath for a signed release", () => {
    const feed = chooseFeed(signed, ["--release"])
    expect(feed).toEqual({ kind: "github" })
    expect(builderFeedArgs(feed)).toEqual([
      "-c.publish.provider=github",
      "-c.publish.owner=Graydyne",
      "-c.publish.repo=loadpath",
      "-c.publish.releaseType=release",
      "--publish",
      "never",
    ])
  })

  it("is nothing for an unsigned build, which could never install an update", () => {
    expect(chooseFeed(unsigned, [])).toEqual({ kind: "none" })
    expect(builderFeedArgs({ kind: "none" })).toEqual(["--publish", "never"])
    expect(() => chooseFeed(unsigned, ["--update-server=http://127.0.0.1:8000/"])).toThrow(
      /needs a signed build/,
    )
  })

  it("is a local test server only on this machine", () => {
    const feed = chooseFeed(signed, ["--release", "--update-server=http://127.0.0.1:8000/"])
    expect(feed).toEqual({ kind: "test-server", url: "http://127.0.0.1:8000/" })
    expect(builderFeedArgs(feed)).toContain("-c.publish.provider=generic")
    for (const url of ["https://example.com/", "http://192.168.1.2:80/", "http://127.0.0.1/"])
      expect(() => chooseFeed(signed, [`--update-server=${url}`])).toThrow(/local test server/)
  })

  it("never publishes, and refuses to be asked to", () => {
    expect(builderPassThrough(["--release", "--arm64", "--publish", "never"])).toEqual(["--arm64"])
    expect(() => builderPassThrough(["--publish", "always"])).toThrow(/never publishes/)
    expect(() => builderPassThrough(["-p", "onTag"])).toThrow(/never publishes/)
    expect(() => builderPassThrough(["--publish=always"])).toThrow(/never publishes/)
  })

  it("is chosen by dist.ts only: the static config names no feed", () => {
    const config = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"))
    expect(config.build.publish).toBeUndefined()
    expect(config.repository).toBeUndefined()
    const dist = readFileSync(join(desktop, "scripts", "dist.ts"), "utf8")
    expect(dist).toContain("...builderFeedArgs(feed)")
  })
})
