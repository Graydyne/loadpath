import { userInfo } from "node:os"
import { type ParseArgsConfig, parseArgs } from "node:util"
import {
  type Author,
  ERROR_RETRY,
  type LoadpathError,
  type RetryDisposition,
} from "@loadpath/contracts"
import { formatError } from "@loadpath/mcp"
import { Result } from "effect"

/*
 * Shared CLI plumbing: argument parsing that turns mistakes into usage errors with a fix, one
 * output path for text and --json, and stable exit codes.
 */

export const EXIT = {
  ok: 0,
  /** A command failed, the run was refused, or check found errors. */
  failed: 1,
  /** Bad arguments. */
  usage: 2,
  /** Every command worked but an --assert did not hold. */
  assertion: 3,
} as const

export interface CliError {
  readonly kind: "usage" | "failed"
  readonly message: string
  readonly fix: string
  /** Whether running the same command again can succeed (see ERROR_RETRY). */
  readonly retry: RetryDisposition
  readonly code?: string
}

/** A usage error (fix the arguments and run again), or a failure that says whether a retry helps. */
export function cliError(kind: "usage", message: string, fix: string): CliError
export function cliError(
  kind: "failed",
  message: string,
  fix: string,
  retry: RetryDisposition,
): CliError
export function cliError(
  kind: CliError["kind"],
  message: string,
  fix: string,
  retry: RetryDisposition = "after-fix",
): CliError {
  return { kind, message, fix, retry }
}

export const fromToolError = (error: LoadpathError, context?: string): CliError => ({
  kind: "failed",
  code: error.code,
  message: context === undefined ? error.message : `${context}: ${error.message}`,
  fix: error.fix,
  retry: ERROR_RETRY[error.code],
})

export interface Output {
  readonly json: boolean
  /** Human text on stdout (suppressed with --json). */
  readonly text: (line: string) => void
  /** Progress and notes on stderr, both modes. */
  readonly note: (line: string) => void
  /** The one JSON document of a --json run. */
  readonly result: (value: unknown) => void
}

export const output = (json: boolean): Output => ({
  json,
  text: (line) => {
    if (!json) process.stdout.write(`${line}\n`)
  },
  note: (line) => process.stderr.write(`${line}\n`),
  result: (value) => {
    if (json) process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
  },
})

/** Print an error the same way in both modes and return its exit code. */
export const report = (out: Output, error: CliError, toolError?: LoadpathError): number => {
  if (out.json) {
    out.result({
      ok: false,
      error: {
        code: error.code ?? error.kind,
        message: error.message,
        fix: error.fix,
        retry: error.retry,
      },
    })
  } else {
    process.stderr.write(
      `${toolError === undefined ? `error: ${error.message}\nFix: ${error.fix}` : formatError(toolError)}\n`,
    )
  }
  return error.kind === "usage" ? EXIT.usage : EXIT.failed
}

type Options = NonNullable<ParseArgsConfig["options"]>

export const parse = <O extends Options>(
  argv: readonly string[],
  options: O,
  command: string,
): Result.Result<
  ReturnType<typeof parseArgs<{ options: O; allowPositionals: true; args: string[] }>>,
  CliError
> => {
  try {
    return Result.succeed(parseArgs({ args: [...argv], options, allowPositionals: true }))
  } catch (error) {
    const message = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)
    return Result.fail(
      cliError("usage", message, `Run \`loadpath ${command} --help\` for the usage.`),
    )
  }
}

export const defaultAuthor = (name: string | undefined): Author => ({
  kind: "human",
  name: name ?? (process.env["USER"] || userInfo().username || "loadpath-cli"),
})

export const positiveInt = (
  value: string | undefined,
  flag: string,
  fallback: number,
): Result.Result<number, CliError> => {
  if (value === undefined) return Result.succeed(fallback)
  const n = Number(value)
  return Number.isInteger(n) && n > 0
    ? Result.succeed(n)
    : Result.fail(
        cliError(
          "usage",
          `${flag} must be a whole number above 0, got "${value}".`,
          `Example: ${flag} ${fallback}`,
        ),
      )
}
