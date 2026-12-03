import { type LoadpathError, type Problem, ProblemSchema } from "@loadpath/contracts"
import { Result, Schema } from "effect"

export const ProblemsSchema = Schema.Array(ProblemSchema)

export const decodeProblems = (value: unknown): Result.Result<readonly Problem[], LoadpathError> =>
  Result.mapError(Schema.decodeUnknownResult(ProblemsSchema)(value), () => ({
    code: "ProtocolError" as const,
    message: "study.check returned something that is not a list of problems.",
    fix: "Report this bug; the CLI and the session disagree on the check result shape.",
  }))
