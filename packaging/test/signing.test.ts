import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { parseCodesign, signatureProblem } from "../src/signatures.ts"
import {
  IDENTITY_ENV,
  builderEnv,
  builderSigningArgs,
  chooseSigning,
  redact,
} from "../src/signing.ts"

// electron-builder signs with any Developer ID it finds in the keychain unless told not to. A
// build that does so prompts for the key on dev and promote builds, and ships a signature nobody
// chose. These hold the build to: unsigned unless a release names its identity.
const repo = join(import.meta.dirname, "..", "..")
const desktop = join(repo, "apps", "desktop")
const config = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")).build
const NAME = "Jane Doe (ABCDE12345)"

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const noFile = join(tmpdir(), "loadpath-no-signing-file.json")

describe("the desktop build config", () => {
  it("never names an identity or forces signing, so the choice stays with dist.ts", () => {
    expect(config.mac.identity).toBeUndefined()
    expect(config.forceCodeSigning).toBeUndefined()
    expect(config.mac.forceCodeSigning).toBeUndefined()
    expect(config.mac.hardenedRuntime).toBe(true)
    expect(config.mac.entitlementsInherit).toBe(config.mac.entitlements)
  })

  it("is only ever run by dist.ts through builderEnv, which turns auto-discovery off", () => {
    const dist = readFileSync(join(desktop, "scripts", "dist.ts"), "utf8")
    expect(dist.match(/"electron-builder"/g)).toHaveLength(1)
    expect(dist).toContain("env: builderEnv(process.env, signing)")
  })
})

describe("the signing choice", () => {
  it("is unsigned for pnpm dist, whatever the shell holds", () => {
    const shell = { CSC_NAME: NAME, [IDENTITY_ENV]: NAME, CSC_IDENTITY_AUTO_DISCOVERY: "true" }
    const signing = chooseSigning(false, shell, noFile)
    expect(signing).toEqual({ kind: "unsigned" })
    const env = builderEnv(shell, signing)
    expect(env["CSC_IDENTITY_AUTO_DISCOVERY"]).toBe("false")
    expect(env["CSC_NAME"]).toBeUndefined()
    expect(builderSigningArgs(signing)).toEqual([])
  })

  it("signs a release with the named identity, auto-discovery still off", () => {
    const signing = chooseSigning(
      true,
      { [IDENTITY_ENV]: `Developer ID Application: ${NAME}` },
      noFile,
    )
    expect(signing).toEqual({ kind: "developer-id", identity: NAME })
    const env = builderEnv({}, signing)
    expect(env["CSC_NAME"]).toBe(NAME)
    expect(env["CSC_IDENTITY_AUTO_DISCOVERY"]).toBe("false")
    expect(builderSigningArgs(signing)).toEqual(["-c.dmg.sign=true"])
  })

  it("reads the identity from the untracked file when the environment has none", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-signing-"))
    dirs.push(dir)
    const file = join(dir, "signing.local.json")
    writeFileSync(file, JSON.stringify({ identity: NAME }))
    expect(chooseSigning(true, {}, file)).toEqual({ kind: "developer-id", identity: NAME })
  })

  it("refuses a release with no identity, or one that is not a Developer ID name", () => {
    expect(() => chooseSigning(true, {}, noFile)).toThrow(IDENTITY_ENV)
    expect(() => chooseSigning(true, { [IDENTITY_ENV]: "Jane Doe" }, noFile)).toThrow(
      "does not hold a Developer ID Application name",
    )
  })

  it("keeps the identity, its team and certificate hashes out of the build log", () => {
    const signing = chooseSigning(true, { [IDENTITY_ENV]: NAME }, noFile)
    const line = `signing identityName=Developer ID Application: ${NAME} identityHash=${"AB12".repeat(10)} team ABCDE12345`
    expect(redact(line, signing)).toBe(
      "signing identityName=Developer ID Application: <identity> identityHash=<hash> team <team>",
    )
  })
})

/** A `codesign -dv` report, as codesign prints it. */
const report = (flags: string, team: string, adhoc = false) =>
  [
    `Executable=/x`,
    `CodeDirectory v=20500 size=1 flags=${flags} hashes=1+0 location=embedded`,
    adhoc ? "Signature=adhoc" : "Authority=Developer ID Application: x",
    `TeamIdentifier=${team}`,
  ].join("\n")

describe("a signed binary", () => {
  it("passes with the app's team and the hardened runtime", () => {
    expect(signatureProblem(parseCodesign(report("0x10000(runtime)", "T1")), "T1")).toBeNull()
  })

  it("fails when ad hoc, from another team, or without the hardened runtime", () => {
    expect(signatureProblem(parseCodesign(report("0x2(adhoc)", "not set", true)), "T1")).toBe(
      "signed ad hoc",
    )
    expect(signatureProblem(parseCodesign(report("0x10000(runtime)", "T2")), "T1")).toBe(
      "signed by another team",
    )
    expect(signatureProblem(parseCodesign(report("0x0(none)", "T1")), "T1")).toBe(
      "signed without the hardened runtime",
    )
  })
})
