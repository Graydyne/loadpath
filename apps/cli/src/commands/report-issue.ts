import { dirname, resolve } from "node:path"
import { DIAGNOSTICS_INCLUDES, type DiagnosticsInclude, type IssueDraft } from "@loadpath/contracts"
import { formatIssueDraft } from "@loadpath/text"
import type { Host } from "@loadpath/tools"
import { Result } from "effect"
import { EXIT, defaultAuthor, report as fail, start, toolFailure, usage } from "../cli.ts"
import { newStudy, runStudy } from "../study.ts"

export const REPORT_ISSUE_HELP = `Usage: loadpath report-issue <study.loadpath.json> [--what "<what went wrong>"] [--include step] [--json | --human]

Open the study and run it, then draft a GitHub issue from what happened: the toolchain, the failing
command and its error, and the mesher and solver log tails. Home paths, your user name and agent
tokens are removed. Prints a link to github.com/Graydyne/loadpath/issues/new with the draft filled
in (or writes loadpath-issue.md next to the study when it is too long for a link). Nothing is sent:
you read the draft and file it yourself.

Options:
  --what <text>       The issue's title: what went wrong, in your words (default: the error)
  --include step      List the part's STEP file for you to attach (left out unless you ask)`

/** The --include flags, checked here at the edge: only what a draft may carry. */
const includes = (
  values: readonly string[] | undefined,
): Result.Result<readonly DiagnosticsInclude[], string> => {
  const out: DiagnosticsInclude[] = []
  for (const value of values ?? []) {
    const known = DIAGNOSTICS_INCLUDES.find((i) => i === value)
    if (known === undefined)
      return Result.fail(`--include takes ${DIAGNOSTICS_INCLUDES.join(", ")}, not "${value}".`)
    out.push(known)
  }
  return Result.succeed(out)
}

/** A title's worth of an error message: its first sentence, at most 100 characters. */
const firstSentence = (message: string): string => {
  const sentence = /^.*?[.!?](?=\s|$)/.exec(message)?.[0] ?? message
  return sentence.length <= 100 ? sentence : `${sentence.slice(0, 99)}…`
}

export const reportIssue = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    { what: { type: "string" }, include: { type: "string", multiple: true } },
    "report-issue",
    REPORT_ISSUE_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const file = positionals[0]
  const help = "Run `loadpath report-issue --help` for the usage."
  if (file === undefined) return fail(out, usage("loadpath report-issue needs a study file.", help))
  const include = includes(values.include)
  if (Result.isFailure(include)) return fail(out, usage(include.failure, help))
  const author = defaultAuthor(undefined)
  const path = resolve(file)
  const study = newStudy(host, dirname(path), author)
  out.nameFrom(() => study.session.snapshot())
  // Reproduce: a failure here is what the draft reports, so it does not stop the draft.
  const opened = await study.client.run({ cmd: "study.open", path })
  const ran = Result.isFailure(opened) ? null : await runStudy(host, study, out)
  const failed = Result.isFailure(opened)
    ? opened.failure
    : ran !== null && Result.isFailure(ran)
      ? ran.failure
      : null
  const what =
    values.what ??
    (failed === null
      ? "Loadpath runs this study, but something is wrong"
      : `${failed._tag}: ${firstSentence(failed.message)}`)
  const drafted = await study.client.run({
    cmd: "diagnostics.report",
    what,
    ...(include.success.length === 0 ? {} : { include: include.success }),
  })
  if (Result.isFailure(drafted)) return fail(out, toolFailure(drafted.failure))
  const draft: IssueDraft = drafted.success
  out.text(formatIssueDraft(draft))
  out.result({ ok: true, draft })
  return EXIT.ok
}
