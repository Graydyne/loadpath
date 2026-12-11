import { RELEASE_REPO, ReleaseVersionSchema } from "@loadpath/contracts"
import { Schema } from "effect"

/*
 * The newest published release, for builds that do not update themselves (Windows, Linux, an
 * unsigned Mac build): Check for Updates asks GitHub, and a newer version is offered as its
 * release page, never installed. Only the version crosses this boundary, checked; the page the
 * person is sent to is built from it (releaseNotesUrl), not taken from the reply.
 */

/** The newest release's version; rejects when there is no answer, with the detail for the log. */
export type LatestRelease = () => Promise<string>

const LATEST_URL = `https://api.github.com/repos/${RELEASE_REPO.owner}/${RELEASE_REPO.repo}/releases/latest`
const TIMEOUT_MS = 15_000

const LatestReplySchema = Schema.Struct({ tag_name: Schema.String })
const decodeReply = Schema.decodeUnknownSync(LatestReplySchema)
const isReleaseVersion = Schema.is(ReleaseVersionSchema)

/** GitHub's latest release (drafts and prereleases are never "latest"), through `fetch`. */
export const githubLatest =
  (get: typeof fetch): LatestRelease =>
  async () => {
    const reply = await get(LATEST_URL, {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!reply.ok) throw new Error(`${LATEST_URL} answered ${String(reply.status)}`)
    const tag = decodeReply(await reply.json()).tag_name
    const version = tag.replace(/^v/, "")
    if (!isReleaseVersion(version)) throw new Error(`the latest release is tagged "${tag}"`)
    return version
  }

const parts = (version: string) => {
  const [core = "", pre = ""] = version.split("-", 2)
  return { numbers: core.split(".").map(Number), pre }
}

/** Whether release version `a` comes after `b` ("0.2.0" after "0.2.0-beta.1" after "0.1.9"). */
export const isNewer = (a: string, b: string): boolean => {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < 3; i++) {
    const d = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0)
    if (d !== 0) return d > 0
  }
  if (x.pre === y.pre) return false
  if (x.pre === "") return true
  if (y.pre === "") return false
  return x.pre.localeCompare(y.pre, "en", { numeric: true }) > 0
}
