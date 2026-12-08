import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { parseCodesign, signatureProblem } from "../src/signatures.ts"
import {
  IDENTITY_ENV,
  NOTARY_ENV,
  builderEnv,
  builderSigningArgs,
  chooseSigning,
  notarytoolSubmitArgs,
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
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "loadpath-signing-"))
  dirs.push(dir)
  return dir
}
/** A stand-in for the .p8 file: only its path matters here. */
const keyFile = () => {
  const key = join(tempDir(), "AuthKey_KEYID12345.p8")
  writeFileSync(key, "not a key")
  return key
}
const KEY_ID = "KEYID12345"
const ISSUER = "c055ca8c-e5a8-4836-b61d-aa5794eeb3f4"
const notaryEnv = (key: string) => ({
  [IDENTITY_ENV]: NAME,
  [NOTARY_ENV.keyPath]: key,
  [NOTARY_ENV.keyId]: KEY_ID,
  [NOTARY_ENV.issuer]: ISSUER,
})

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
  it("is unsigned for bun run dist, whatever the shell holds", () => {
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
    expect(signing).toEqual({ kind: "developer-id", identity: NAME, notarize: null })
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
    expect(chooseSigning(true, {}, file)).toEqual({
      kind: "developer-id",
      identity: NAME,
      notarize: null,
    })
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

describe("notarisation", () => {
  it("reads the API key's path, ID and issuer from the untracked file", () => {
    const key = keyFile()
    const file = join(tempDir(), "signing.local.json")
    writeFileSync(
      file,
      JSON.stringify({
        identity: NAME,
        notarize: { apiKeyPath: key, apiKeyId: KEY_ID, apiIssuer: ISSUER },
      }),
    )
    expect(chooseSigning(true, {}, file)).toEqual({
      kind: "developer-id",
      identity: NAME,
      notarize: { keyPath: key, keyId: KEY_ID, issuer: ISSUER },
    })
  })

  it("takes the environment over the file", () => {
    const fromFile = keyFile()
    const fromEnv = keyFile()
    const file = join(tempDir(), "signing.local.json")
    writeFileSync(
      file,
      JSON.stringify({
        identity: "Someone Else (ZZZZZ99999)",
        notarize: { apiKeyPath: fromFile, apiKeyId: "OTHERKEY99", apiIssuer: ISSUER },
      }),
    )
    expect(chooseSigning(true, notaryEnv(fromEnv), file)).toEqual({
      kind: "developer-id",
      identity: NAME,
      notarize: { keyPath: fromEnv, keyId: KEY_ID, issuer: ISSUER },
    })
  })

  it("is never part of bun run dist, even when the shell holds the settings", () => {
    expect(chooseSigning(false, notaryEnv(keyFile()), noFile)).toEqual({ kind: "unsigned" })
  })

  it("refuses a key file that is not there, before anything is built", () => {
    const missing = join(tempDir(), "AuthKey_GONE.p8")
    expect(() =>
      chooseSigning(true, { ...notaryEnv(missing), [NOTARY_ENV.keyPath]: missing }, noFile),
    ).toThrow(`The App Store Connect API key file ${missing} does not exist.`)
  })

  it("refuses settings that are incomplete or malformed", () => {
    const key = keyFile()
    expect(() =>
      chooseSigning(true, { ...notaryEnv(key), [NOTARY_ENV.issuer]: undefined }, noFile),
    ).toThrow(NOTARY_ENV.issuer)
    expect(() =>
      chooseSigning(true, { ...notaryEnv(key), [NOTARY_ENV.keyId]: "short" }, noFile),
    ).toThrow("Key ID")
    expect(() =>
      chooseSigning(true, { ...notaryEnv(key), [NOTARY_ENV.issuer]: "not-a-uuid" }, noFile),
    ).toThrow("Issuer ID")
    expect(() =>
      chooseSigning(true, { ...notaryEnv(key), [NOTARY_ENV.keyPath]: "AuthKey.p8" }, noFile),
    ).toThrow("absolute path")
  })

  it("hands electron-builder the APPLE_* key only for a notarised release", () => {
    const key = keyFile()
    const env = builderEnv({}, chooseSigning(true, notaryEnv(key), noFile))
    expect(env["APPLE_API_KEY"]).toBe(key)
    expect(env["APPLE_API_KEY_ID"]).toBe(KEY_ID)
    expect(env["APPLE_API_ISSUER"]).toBe(ISSUER)
    for (const name of Object.values(NOTARY_ENV)) expect(env[name]).toBeUndefined()
  })

  it("strips every APPLE_* variable from a build that does not notarise", () => {
    const shell = {
      APPLE_API_KEY: "/k.p8",
      APPLE_API_KEY_ID: KEY_ID,
      APPLE_API_ISSUER: ISSUER,
      APPLE_ID: "a@b.c",
      APPLE_APP_SPECIFIC_PASSWORD: "x",
      APPLE_TEAM_ID: "ABCDE12345",
      APPLE_KEYCHAIN_PROFILE: "p",
      PATH: "/bin",
    }
    for (const signing of [
      chooseSigning(false, shell, noFile),
      chooseSigning(true, { ...shell, [IDENTITY_ENV]: NAME }, noFile),
    ]) {
      const env = builderEnv(shell, signing)
      expect(Object.keys(env).filter((k) => k.startsWith("APPLE_"))).toEqual([])
      expect(env["PATH"]).toBe("/bin")
    }
  })

  it("notarises the DMG itself only in a notarised release, with the same key", () => {
    const key = keyFile()
    const signing = chooseSigning(true, notaryEnv(key), noFile)
    expect(builderSigningArgs(signing)).toEqual([
      "-c.dmg.sign=true",
      "-c.dmg.writeUpdateInfo=false",
    ])
    expect(notarytoolSubmitArgs("/out/L.dmg", signing)).toEqual([
      "notarytool",
      "submit",
      "/out/L.dmg",
      "--key",
      key,
      "--key-id",
      KEY_ID,
      "--issuer",
      ISSUER,
      "--wait",
      "--output-format",
      "json",
    ])
    expect(
      notarytoolSubmitArgs("/out/L.dmg", chooseSigning(true, { [IDENTITY_ENV]: NAME }, noFile)),
    ).toBeNull()
  })

  it("keeps the key's path, ID and issuer out of the build log", () => {
    const key = keyFile()
    const signing = chooseSigning(true, notaryEnv(key), noFile)
    const line = `notarize appleApiKey=${key} appleApiKeyId=${KEY_ID} appleApiIssuer=${ISSUER} as ${NAME}`
    expect(redact(line, signing)).toBe(
      "notarize appleApiKey=<api-key> appleApiKeyId=<key-id> appleApiIssuer=<issuer> as <identity>",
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
