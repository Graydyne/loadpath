import { dirname, resolve } from "node:path"
import {
  type Author,
  type LoadpathError,
  type ResultSummary,
  ResultSummarySchema,
} from "@loadpath/contracts"
import { type Session, createSession } from "@loadpath/server"
import { Result, Schema } from "effect"
import type { Output } from "./cli.ts"

/** Run one command; a failed command is a Result failure carrying its {code, message, fix}. */
export const exec = async (
  session: Session,
  command: Readonly<Record<string, unknown>>,
  author: Author,
): Promise<Result.Result<unknown, LoadpathError>> => {
  const result = await session.execute(command, author)
  return result.ok ? Result.succeed(result.value) : Result.fail(result.error)
}

export const newSession = (workDir: string, sweepLimit?: number): Session =>
  createSession({ workDir: resolve(workDir), ...(sweepLimit === undefined ? {} : { sweepLimit }) })

/** A session with the study file opened; relative paths resolve next to the file. */
export const openStudy = async (
  file: string,
  author: Author,
  sweepLimit?: number,
): Promise<Result.Result<Session, LoadpathError>> => {
  const path = resolve(file)
  const session = newSession(dirname(path), sweepLimit)
  return Result.map(await exec(session, { cmd: "study.open", path }, author), () => session)
}

const decodeSummary = (value: unknown): Result.Result<ResultSummary, LoadpathError> =>
  Result.mapError(Schema.decodeUnknownResult(ResultSummarySchema)(value), () => ({
    code: "ProtocolError" as const,
    message: "study.run returned something that is not a result summary.",
    fix: "Report this bug; the CLI and the session disagree on the summary shape.",
  }))

/** Run the study, reporting each stage on stderr. */
export const runStudy = async (
  session: Session,
  author: Author,
  out: Output,
): Promise<Result.Result<ResultSummary, LoadpathError>> => {
  let stage = ""
  const stop = session.subscribe((event) => {
    if (event.type === "run.progress" && event.stage !== stage) {
      stage = event.stage
      out.note(`loadpath: ${stage} (${Math.round(event.pct)}%)`)
    }
  })
  // Ctrl-C cancels the run (the solver stops, no process is left behind); a second one quits.
  const cancel = () => {
    out.note("loadpath: cancelling the run (Ctrl-C again to quit at once)")
    process.once("SIGINT", () => process.exit(130))
    void session.execute({ cmd: "study.cancel" }, author)
  }
  process.once("SIGINT", cancel)
  try {
    return Result.flatMap(await exec(session, { cmd: "study.run" }, author), decodeSummary)
  } finally {
    process.removeListener("SIGINT", cancel)
    stop()
  }
}
