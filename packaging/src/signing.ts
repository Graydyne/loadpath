/*
 * How a macOS installer is signed and notarised, chosen on purpose. electron-builder signs with
 * whatever Developer ID it finds in the login keychain, and notarises whenever APPLE_* variables
 * are set, unless told not to; Loadpath never lets it do either on its own. `bun run dist` is
 * unsigned; `bun run dist:release` signs with one named identity and, when an App Store Connect API
 * key is named too, notarises. Both come from the environment or an untracked file, and are kept
 * out of the build output.
 */
import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"

/** The identity's name without electron-builder's forbidden prefix: "Jane Doe (ABCDE12345)". */
export type DeveloperIdName = string & { readonly __brand: "DeveloperIdName" }

/** An App Store Connect API key, for notarytool: the .p8 file's absolute path, its ID, the issuer. */
export interface NotaryKey {
  readonly keyPath: string
  readonly keyId: string
  readonly issuer: string
}

export type MacSigning =
  | { readonly kind: "unsigned" }
  | {
      readonly kind: "developer-id"
      readonly identity: DeveloperIdName
      /** null: signed but not notarised. */
      readonly notarize: NotaryKey | null
    }

/** Where a release build reads the identity from, in this order. */
export const IDENTITY_ENV = "LOADPATH_MAC_IDENTITY"
export const SIGNING_FILE = join(
  import.meta.dirname,
  "..",
  "..",
  "apps",
  "desktop",
  "signing.local.json",
)

/** Where a release reads the notarisation key from, before the file's `notarize` block. */
export const NOTARY_ENV = {
  keyPath: "LOADPATH_NOTARY_KEY",
  keyId: "LOADPATH_NOTARY_KEY_ID",
  issuer: "LOADPATH_NOTARY_ISSUER",
} as const

const PREFIX = "Developer ID Application:"

/** A Developer ID Application name, with or without its prefix; null when it is not one. */
export const parseDeveloperIdName = (raw: string): DeveloperIdName | null => {
  const name = raw.trim().startsWith(PREFIX) ? raw.trim().slice(PREFIX.length).trim() : raw.trim()
  return /^.+ \([A-Z0-9]{10}\)$/.test(name) ? (name as DeveloperIdName) : null
}

/** The file's `notarize` block, as written: `{ apiKeyPath, apiKeyId, apiIssuer }`. */
const FILE_FIELDS = { keyPath: "apiKeyPath", keyId: "apiKeyId", issuer: "apiIssuer" } as const

const parseNotaryKey = (
  raw: Readonly<Record<keyof NotaryKey, unknown>>,
  source: string,
): NotaryKey => {
  const missing = (Object.keys(raw) as (keyof NotaryKey)[]).filter(
    (k) => typeof raw[k] !== "string" || raw[k] === "",
  )
  if (missing.length > 0)
    throw new Error(
      `Notarisation needs the API key's path, Key ID and Issuer ID together; ${source} lacks ${missing.join(", ")}. See packaging/MACOS.md.`,
    )
  const { keyPath, keyId, issuer } = raw as Record<keyof NotaryKey, string>
  if (!isAbsolute(keyPath))
    throw new Error(
      `The App Store Connect API key in ${source} must be an absolute path to the .p8 file.`,
    )
  if (!existsSync(keyPath))
    throw new Error(`The App Store Connect API key file ${keyPath} does not exist.`)
  if (!/^[A-Z0-9]{10}$/.test(keyId))
    throw new Error(
      `The Key ID in ${source} is not an App Store Connect Key ID (10 letters and digits).`,
    )
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuer))
    throw new Error(`The Issuer ID in ${source} is not an App Store Connect Issuer ID (a UUID).`)
  return { keyPath, keyId, issuer }
}

/** The key from the environment when any of its variables is set, else from the file, else none. */
const chooseNotaryKey = (
  env: Readonly<Record<string, string | undefined>>,
  stored: { notarize?: unknown } | null,
  file: string,
): NotaryKey | null => {
  const names = Object.values(NOTARY_ENV)
  if (names.some((n) => env[n] !== undefined && env[n] !== ""))
    return parseNotaryKey(
      {
        keyPath: env[NOTARY_ENV.keyPath],
        keyId: env[NOTARY_ENV.keyId],
        issuer: env[NOTARY_ENV.issuer],
      },
      names.join(", "),
    )
  const block = stored?.notarize
  if (block === undefined) return null
  if (typeof block !== "object" || block === null)
    throw new Error(`"notarize" in ${file} must be { "apiKeyPath", "apiKeyId", "apiIssuer" }.`)
  const fields = block as Record<string, unknown>
  return parseNotaryKey(
    {
      keyPath: fields[FILE_FIELDS.keyPath],
      keyId: fields[FILE_FIELDS.keyId],
      issuer: fields[FILE_FIELDS.issuer],
    },
    `"notarize" in ${file}`,
  )
}

/**
 * The signing a build asked for. Unsigned unless `release`; a release with no identity, or one
 * that is not a Developer ID Application name, is refused before anything is built, and so is
 * a notarisation key that is incomplete or whose file is missing.
 */
export const chooseSigning = (
  release: boolean,
  env: Readonly<Record<string, string | undefined>>,
  file: string = SIGNING_FILE,
): MacSigning => {
  if (!release) return { kind: "unsigned" }
  const stored = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as { identity?: unknown; notarize?: unknown })
    : null
  const fromEnv = env[IDENTITY_ENV]
  const raw = fromEnv !== undefined && fromEnv !== "" ? fromEnv : stored?.identity
  if (typeof raw !== "string" || raw === "")
    throw new Error(
      `A release build signs with a named Developer ID: set ${IDENTITY_ENV}, or write {"identity": "<Name (TEAMID)>"} to ${file} (untracked). See packaging/MACOS.md.`,
    )
  const identity = parseDeveloperIdName(raw)
  if (identity === null)
    throw new Error(
      `${IDENTITY_ENV} or ${file} does not hold a Developer ID Application name ("Name (TEAMID)").`,
    )
  return { kind: "developer-id", identity, notarize: chooseNotaryKey(env, stored, file) }
}

/**
 * electron-builder's environment for a signing choice. Keychain auto-discovery is always off;
 * only a release names an identity (CSC_NAME), and only a notarised release carries APPLE_*
 * variables: any from the shell are dropped, since electron-builder notarises whenever it sees
 * them. A certificate file passed as CSC_LINK (CI) is left alone: that is a choice too.
 */
export const builderEnv = (
  base: Readonly<Record<string, string | undefined>>,
  signing: MacSigning,
): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = { ...base, CSC_IDENTITY_AUTO_DISCOVERY: "false" }
  for (const name of Object.keys(env)) if (name.startsWith("APPLE_")) delete env[name]
  for (const name of ["CSC_NAME", IDENTITY_ENV, ...Object.values(NOTARY_ENV)]) delete env[name]
  if (signing.kind === "unsigned") return env
  env["CSC_NAME"] = signing.identity
  if (signing.notarize !== null) {
    env["APPLE_API_KEY"] = signing.notarize.keyPath
    env["APPLE_API_KEY_ID"] = signing.notarize.keyId
    env["APPLE_API_ISSUER"] = signing.notarize.issuer
  }
  return env
}

/**
 * Extra electron-builder flags: a release also signs the DMG, so Gatekeeper can assess it. A
 * notarised release staples the DMG after electron-builder is done (electron-builder notarises
 * only the app), which would leave a DMG blockmap and latest-mac.yml entry stale, so it writes
 * none: the updater downloads the zip, never the DMG.
 */
export const builderSigningArgs = (signing: MacSigning): readonly string[] =>
  signing.kind === "unsigned"
    ? []
    : signing.notarize === null
      ? ["-c.dmg.sign=true"]
      : ["-c.dmg.sign=true", "-c.dmg.writeUpdateInfo=false"]

/** `xcrun` arguments that notarise a DMG with the release's key; null when it does not notarise. */
export const notarytoolSubmitArgs = (file: string, signing: MacSigning): string[] | null =>
  signing.kind === "unsigned" || signing.notarize === null
    ? null
    : [
        "notarytool",
        "submit",
        file,
        "--key",
        signing.notarize.keyPath,
        "--key-id",
        signing.notarize.keyId,
        "--issuer",
        signing.notarize.issuer,
        "--wait",
        "--output-format",
        "json",
      ]

/**
 * One line of build output with the identity, its team, certificate hashes and the notarisation
 * key's path, ID and issuer taken out.
 */
export const redact = (line: string, signing: MacSigning): string => {
  if (signing.kind === "unsigned") return line
  const team = /\(([A-Z0-9]{10})\)$/.exec(signing.identity)?.[1] ?? ""
  let out = line
  if (signing.notarize !== null) {
    const { keyPath, keyId, issuer } = signing.notarize
    out = out.split(keyPath).join("<api-key>").split(keyId).join("<key-id>")
    out = out.split(issuer).join("<issuer>")
  }
  out = out.split(signing.identity).join("<identity>")
  if (team !== "") out = out.split(team).join("<team>")
  return out.replace(/\b[0-9A-F]{40}\b/g, "<hash>")
}
