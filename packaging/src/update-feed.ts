/*
 * Where an installed Loadpath looks for its updates, chosen per build like its signing
 * (signing.ts). electron-builder writes the feed into the app as `Resources/app-update.yml`, and
 * next to the installers `latest-mac.yml` (the version, the zip's name, size and sha512) and a
 * `.blockmap` per zip and DMG, for differential downloads.
 *
 * Only a signed release carries a feed. Squirrel.Mac installs an update only when it is signed by
 * the same Developer ID as the running app, so an unsigned build could never install one; without
 * `app-update.yml` the app says it does not update itself (apps/desktop/src/updates). Nothing here
 * publishes: dist.ts always passes `--publish never`, and a release is uploaded by hand.
 */
import type { MacSigning } from "./signing.ts"

/** The GitHub repository whose releases a signed build updates from. */
export const RELEASE_REPO = { owner: "Graydyne", repo: "loadpath" } as const

export type UpdateFeed =
  | { readonly kind: "none" }
  | { readonly kind: "github" }
  /** A loopback HTTP server holding latest-mac.yml and the zip: the local end-to-end test. */
  | { readonly kind: "test-server"; readonly url: string }

/** The flag dist.ts takes for the local test: `--update-server=http://127.0.0.1:<port>/`. */
export const UPDATE_SERVER_FLAG = "--update-server="

const loopback = (raw: string): string | null => {
  try {
    const url = new URL(raw)
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port !== ""
      ? url.href
      : null
  } catch {
    return null
  }
}

/** The feed a build carries; refuses a test server on an unsigned build, or one off this machine. */
export const chooseFeed = (signing: MacSigning, argv: readonly string[]): UpdateFeed => {
  const flag = argv.find((a) => a.startsWith(UPDATE_SERVER_FLAG))
  if (flag === undefined)
    return signing.kind === "developer-id" ? { kind: "github" } : { kind: "none" }
  if (signing.kind !== "developer-id")
    throw new Error(
      `${UPDATE_SERVER_FLAG} needs a signed build (dist:release): Squirrel.Mac installs only updates signed by the running app's Developer ID.`,
    )
  const url = loopback(flag.slice(UPDATE_SERVER_FLAG.length))
  if (url === null)
    throw new Error(`${UPDATE_SERVER_FLAG} takes a local test server: http://127.0.0.1:<port>/.`)
  return { kind: "test-server", url }
}

/** electron-builder flags for the feed. Every build passes `--publish never`: nothing uploads. */
export const builderFeedArgs = (feed: UpdateFeed): readonly string[] => {
  const never = ["--publish", "never"]
  switch (feed.kind) {
    case "none":
      return never
    case "github":
      return [
        "-c.publish.provider=github",
        `-c.publish.owner=${RELEASE_REPO.owner}`,
        `-c.publish.repo=${RELEASE_REPO.repo}`,
        "-c.publish.releaseType=release",
        ...never,
      ]
    case "test-server":
      // A test version such as 0.1.1-test still writes latest-mac.yml, which the app reads.
      return [
        "-c.publish.provider=generic",
        `-c.publish.url=${feed.url}`,
        "-c.detectUpdateChannel=false",
        ...never,
      ]
  }
}

/**
 * dist.ts's own flags taken out of the electron-builder arguments. `--publish never` (CI passes
 * it) is dropped because builderFeedArgs always adds it; any other publish choice is refused.
 */
export const builderPassThrough = (argv: readonly string[]): readonly string[] => {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ""
    if (arg === "--release" || arg.startsWith(UPDATE_SERVER_FLAG)) continue
    if (arg === "--publish" || arg === "-p") {
      if (argv[i + 1] !== "never")
        throw new Error("dist.ts never publishes: upload a release by hand (packaging/MACOS.md).")
      i += 1
      continue
    }
    if (arg.startsWith("--publish=") || arg.startsWith("-p="))
      throw new Error("dist.ts never publishes: upload a release by hand (packaging/MACOS.md).")
    out.push(arg)
  }
  return out
}
