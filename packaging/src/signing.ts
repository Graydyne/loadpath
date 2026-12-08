/*
 * How a macOS installer is signed, chosen on purpose. electron-builder signs with whatever
 * Developer ID it finds in the login keychain unless told not to; Loadpath never lets it look.
 * `pnpm dist` is unsigned; `pnpm dist:release` signs with one named identity, read from the
 * environment or an untracked file, and keeps that name out of the build output.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** The identity's name without electron-builder's forbidden prefix: "Jane Doe (ABCDE12345)". */
export type DeveloperIdName = string & { readonly __brand: "DeveloperIdName" }

export type MacSigning =
  | { readonly kind: "unsigned" }
  | { readonly kind: "developer-id"; readonly identity: DeveloperIdName }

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

const PREFIX = "Developer ID Application:"

/** A Developer ID Application name, with or without its prefix; null when it is not one. */
export const parseDeveloperIdName = (raw: string): DeveloperIdName | null => {
  const name = raw.trim().startsWith(PREFIX) ? raw.trim().slice(PREFIX.length).trim() : raw.trim()
  return /^.+ \([A-Z0-9]{10}\)$/.test(name) ? (name as DeveloperIdName) : null
}

/**
 * The signing a build asked for. Unsigned unless `release`; a release with no identity, or one
 * that is not a Developer ID Application name, is refused before anything is built.
 */
export const chooseSigning = (
  release: boolean,
  env: Readonly<Record<string, string | undefined>>,
  file: string = SIGNING_FILE,
): MacSigning => {
  if (!release) return { kind: "unsigned" }
  const fromEnv = env[IDENTITY_ENV]
  const raw =
    fromEnv !== undefined && fromEnv !== ""
      ? fromEnv
      : existsSync(file)
        ? (JSON.parse(readFileSync(file, "utf8")) as { identity?: unknown }).identity
        : undefined
  if (typeof raw !== "string" || raw === "")
    throw new Error(
      `A release build signs with a named Developer ID: set ${IDENTITY_ENV}, or write {"identity": "<Name (TEAMID)>"} to ${file} (untracked). See packaging/MACOS.md.`,
    )
  const identity = parseDeveloperIdName(raw)
  if (identity === null)
    throw new Error(
      `${IDENTITY_ENV} or ${file} does not hold a Developer ID Application name ("Name (TEAMID)").`,
    )
  return { kind: "developer-id", identity }
}

/**
 * electron-builder's environment for a signing choice. Keychain auto-discovery is always off;
 * only a release names an identity (CSC_NAME). A certificate file passed as CSC_LINK (CI) is
 * left alone: that is a choice too.
 */
export const builderEnv = (
  base: Readonly<Record<string, string | undefined>>,
  signing: MacSigning,
): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = { ...base, CSC_IDENTITY_AUTO_DISCOVERY: "false" }
  delete env["CSC_NAME"]
  delete env[IDENTITY_ENV]
  if (signing.kind === "developer-id") env["CSC_NAME"] = signing.identity
  return env
}

/** Extra electron-builder flags: a release also signs the DMG, so Gatekeeper can assess it. */
export const builderSigningArgs = (signing: MacSigning): readonly string[] =>
  signing.kind === "developer-id" ? ["-c.dmg.sign=true"] : []

/** One line of build output with the identity, its team and certificate hashes taken out. */
export const redact = (line: string, signing: MacSigning): string => {
  if (signing.kind === "unsigned") return line
  const team = /\(([A-Z0-9]{10})\)$/.exec(signing.identity)?.[1] ?? ""
  let out = line.split(signing.identity).join("<identity>")
  if (team !== "") out = out.split(team).join("<team>")
  return out.replace(/\b[0-9A-F]{40}\b/g, "<hash>")
}
