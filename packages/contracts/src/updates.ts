import { Schema } from "effect"

/*
 * The desktop app's own update (apps/desktop/src/updates): where it stands, as the app shows it
 * and as an agent reads it with app.update. One union, so a state never carries a field that
 * belongs to another: only "ready" has a version waiting to install, only "failed" a retry time.
 */

/** A release version, as the update feed names it: "0.2.0", "0.3.0-beta.1". */
export const ReleaseVersionSchema = Schema.String.check(
  Schema.isPattern(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
)

const Version = ReleaseVersionSchema

/**
 * - off: this build never updates itself (run from source, unsigned, or not macOS); `reason` says
 *   which, in a sentence.
 * - idle: nothing to install; `checkedAt` is the last check that found nothing (ISO time).
 * - checking: asking the feed now.
 * - available: a newer version exists; it downloads once the person chooses Install.
 * - downloading: the person chose Install; `percent` done.
 * - ready: downloaded and its signature accepted; it installs on restart or the next quit.
 *   `asked` is the agent that last asked the person to restart, and when (ISO time).
 * - restarting: the person chose Restart and nothing held it back.
 * - failed: what failed (`stage`) and why. A failed check knows no version, stays quiet and is
 *   tried again at `retryAt`; a failed download or install of `version` is shown, with Retry.
 */
export const UpdatePhaseSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("off"), reason: Schema.String }),
  Schema.Struct({ state: Schema.Literal("idle"), checkedAt: Schema.NullOr(Schema.String) }),
  Schema.Struct({ state: Schema.Literal("checking") }),
  Schema.Struct({ state: Schema.Literal("available"), version: Version }),
  Schema.Struct({
    state: Schema.Literal("downloading"),
    version: Version,
    percent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  }),
  Schema.Struct({
    state: Schema.Literal("ready"),
    version: Version,
    asked: Schema.NullOr(Schema.Struct({ by: Schema.String, at: Schema.String })),
  }),
  Schema.Struct({ state: Schema.Literal("restarting"), version: Version }),
  Schema.Struct({
    state: Schema.Literal("failed"),
    stage: Schema.Literal("check"),
    error: Schema.String,
    retryAt: Schema.String,
  }),
  Schema.Struct({
    state: Schema.Literal("failed"),
    stage: Schema.Literals(["download", "install"]),
    version: Version,
    error: Schema.String,
    retryAt: Schema.String,
  }),
]).annotate({ identifier: "UpdatePhase" })
export type UpdatePhase = typeof UpdatePhaseSchema.Type
export type UpdateState = UpdatePhase["state"]

/** Where the releases are published (packaging's feed points at the same repository). */
export const RELEASE_REPO = { owner: "Graydyne", repo: "loadpath" } as const

/** The release notes of `version`: its GitHub release, tagged "v0.2.0". */
export const releaseNotesUrl = (version: string): string =>
  `https://github.com/${RELEASE_REPO.owner}/${RELEASE_REPO.repo}/releases/tag/v${version}`

/** The app's update: the version running now and where the next one stands. */
export const UpdateViewSchema = Schema.Struct({
  running: Version,
  update: UpdatePhaseSchema,
}).annotate({ identifier: "UpdateView" })
export type UpdateView = typeof UpdateViewSchema.Type

/**
 * What a check the person asked for (Check for Updates) found, shown where they asked:
 * - latest: nothing newer than `running`.
 * - available: this build updates itself and `version` is on offer; the title bar's button takes
 *   it from there (Install, Restart), the one way an update installs.
 * - download: a build that does not update itself (Windows, Linux, unsigned) found a newer
 *   release; all it offers is that release's GitHub page (`releaseNotesUrl`).
 * - failed: no answer came; `error` is a plain sentence, and the detail is only logged.
 * - off: this build cannot check at all (run from source); `reason` says why.
 */
export const CheckAnswerSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("latest"), running: Version }),
  Schema.Struct({ state: Schema.Literal("available"), version: Version }),
  Schema.Struct({ state: Schema.Literal("download"), version: Version }),
  Schema.Struct({ state: Schema.Literal("failed"), error: Schema.String }),
  Schema.Struct({ state: Schema.Literal("off"), reason: Schema.String }),
]).annotate({ identifier: "CheckAnswer" })
export type CheckAnswer = typeof CheckAnswerSchema.Type

/** What Restart answered: the app is going down now, or why it is not (in a sentence). */
export const RestartAnswerSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("restarting") }),
  Schema.Struct({ state: Schema.Literal("refused"), reason: Schema.String }),
])
export type RestartAnswer = typeof RestartAnswerSchema.Type
