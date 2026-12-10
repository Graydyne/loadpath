import {
  type DiagnosticsReport,
  ISSUE_TRACKER_NEW,
  type IssueDraft,
  type LoadpathError,
  type LoadpathErrorCode,
  type ToolVersions,
  isRecord,
  toolVersionsText,
  toolchainRows,
} from "@loadpath/contracts"
import { Effect, Result } from "effect"
import { writeText } from "./write.ts"
import type { KeptRun } from "./last-run.ts"
import { resolveWrite } from "./paths.ts"
import { type Redacted, redact } from "./redact.ts"
import type { Call, Core, Outcome } from "./state.ts"

/*
 * diagnostics.report (WB-report): a draft GitHub issue for the person to file. Everything it says
 * is gathered here as plain text, passed once through `redact`, and only then made into a link or
 * a file. It sends nothing: the person opens the link, reads the draft and files it themselves.
 */

/** The command that failed last in this session and why; set by the session's `execute`. */
export interface Failure {
  /** The command as it was sent (JSON), before decoding: what the person or agent asked for. */
  readonly command: unknown
  readonly error: LoadpathError
}

/** Browsers and GitHub take links up to about 8 KB; a longer draft goes to a file. */
export const MAX_URL_LENGTH = 8_000
/** The last lines of a log that a draft quotes. */
const LOG_LINES = 60
const COMMAND_CHARS = 1_500
export const ISSUE_FILE = "loadpath-issue.md"

const MESHER_CODES: ReadonlySet<LoadpathErrorCode> = new Set<LoadpathErrorCode>([
  "GeometryImportFailed",
  "NoSolid",
  "TessellationFailed",
  "MeshingFailed",
  "HelperCrashed",
  "ImportTimeout",
  "MeshTimeout",
  "MeshTooLarge",
  "HealFailed",
  "MesherOutputInvalid",
])
const SOLVER_CODES: ReadonlySet<LoadpathErrorCode> = new Set<LoadpathErrorCode>([
  "SolverFailed",
  "SolverTimeout",
  "ResultsUnreadable",
  "RigidBodyMotion",
])

const logName = (code: LoadpathErrorCode): string =>
  MESHER_CODES.has(code) ? "Mesher log" : SOLVER_CODES.has(code) ? "Solver log" : "Log"

const fence = (text: string, lang = ""): string => `\`\`\`${lang}\n${text}\n\`\`\``

const tail = (log: string): string => log.trimEnd().split("\n").slice(-LOG_LINES).join("\n")

const commandJson = (command: unknown): string => {
  const json = JSON.stringify(command) ?? String(command)
  return json.length <= COMMAND_CHARS ? json : `${json.slice(0, COMMAND_CHARS)}…`
}

const failureSection = (failure: Failure | null): string[] => {
  if (failure === null) return ["## Failing command", "No command has failed in this session."]
  const { error } = failure
  const log = isRecord(error.details) ? error.details["log"] : undefined
  return [
    "## Failing command",
    fence(commandJson(failure.command), "json"),
    `Error \`${error._tag}\`: ${error.message}`,
    `Suggested fix: ${error.fix}`,
    ...(typeof log === "string" && log.trim() !== ""
      ? [`## ${logName(error._tag)} (last ${LOG_LINES} lines)`, fence(tail(log), "text")]
      : []),
  ]
}

/** What the session knows for a draft, read at once before anything is awaited. */
interface Facts {
  readonly what: string
  readonly failure: Failure | null
  readonly run: KeptRun | null
  /** The part's STEP file, when the person asked for it and one is loaded. */
  readonly step: { readonly path: string; readonly name: string } | null
  readonly wantsStep: boolean
}

const factsOf = (core: Core, command: DiagnosticsReport): Facts => {
  const part = core.assets.of(core.timeline.present)?.stepPath ?? null
  const wantsStep = command.include?.includes("step") === true
  return {
    what: command.what,
    failure: core.lastFailure,
    run: core.lastRun,
    step:
      wantsStep && part !== null ? { path: part, name: core.platform.path.basename(part) } : null,
    wantsStep,
  }
}

/** The draft's text, before redaction: everything a maintainer needs to reproduce the problem. */
const draftText = (facts: Facts, installed: ToolVersions): string =>
  [
    "## What happened",
    facts.what,
    ...failureSection(facts.failure),
    "## Toolchain",
    `Installed: ${toolVersionsText(installed)}`,
    facts.run === null
      ? "No run has finished in this session."
      : `Last run: ${toolchainRows(facts.run.toolchain)
          .map((r) => `${r.label} ${r.value}`)
          .join(" · ")}`,
    "## Files",
    !facts.wantsStep
      ? "The part's STEP file is not included."
      : facts.step === null
        ? "No part is loaded, so there is no STEP file to attach."
        : `Attach ${facts.step.name} to this issue (drag it into the comment box); Loadpath does not upload it.`,
    "Drafted by Loadpath; home paths, the user name and tokens were removed.",
  ].join("\n\n")

/** The tracker's new-issue page with the title and body filled in. */
const issueUrl = (title: Redacted, body: Redacted): string =>
  `${ISSUE_TRACKER_NEW}?${new URLSearchParams({ title, body }).toString()}`

/** diagnostics.report: the draft as a link, or as a file when it is too long for one. */
export const draftIssue = async (
  core: Core,
  command: DiagnosticsReport,
  { author }: Call,
): Promise<Outcome<IssueDraft>> => {
  // Session state is read here, before the first await; the rest works on these values.
  const privacy = core.config.privacy()
  const facts = factsOf(core, command)
  const target = await resolveWrite(core, ISSUE_FILE, author)
  const installed = await Effect.runPromise(core.platform.solver.toolVersions)
  const title = redact(facts.what, privacy)
  const body = redact(draftText(facts, installed), privacy)
  const attach = facts.step === null ? [] : [facts.step.path]
  const url = issueUrl(title, body)
  if (url.length <= MAX_URL_LENGTH) return Result.succeed({ title, body, url, file: null, attach })
  if (Result.isFailure(target)) return Result.fail(target.failure)
  const written = await writeText(core, target.success, body)
  if (Result.isFailure(written)) return Result.fail(written.failure)
  const pointer = redact(
    `The full report is too long for a link: paste the contents of ${ISSUE_FILE} (Loadpath wrote it next to the study) here.`,
    privacy,
  )
  return Result.succeed({
    title,
    body,
    url: issueUrl(title, pointer),
    file: target.success,
    attach,
  })
}
