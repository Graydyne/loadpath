import { type ParseArgsConfig, parseArgs } from "node:util"
import {
  type AgentPortAuthor,
  COMMAND_LINE,
  type LoadpathError,
  type StudySnapshot,
  Usage,
  errorReply,
  withMessage,
} from "@loadpath/contracts"
import { featureHandles } from "@loadpath/server"
import { type Headless, formatError, withHandles } from "@loadpath/text"
import { Result } from "effect"

/*
 * Shared CLI plumbing: argument parsing that turns mistakes into usage errors with a fix, one
 * output path for text and JSON, and stable exit codes.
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

/**
 * Why a CLI command stopped: its arguments were wrong (exit 2), or a Loadpath command or file
 * failed (exit 1). Either way the error is a LoadpathError, so `--json` prints the same
 * `{code, message, fix, retry}` reply every other surface sends.
 */
export type Failure =
  | { readonly kind: "usage"; readonly error: LoadpathError }
  | { readonly kind: "tool"; readonly error: LoadpathError; readonly context?: string }

/** Bad arguments: fix them and run again. */
export const usage = (message: string, fix: string): Failure => ({
  kind: "usage",
  error: new Usage({ message, fix }),
})

/** A failed command or file; `context` says where (e.g. "script step 2 (study.run)"). */
export const toolFailure = (error: LoadpathError, context?: string): Failure =>
  context === undefined ? { kind: "tool", error } : { kind: "tool", error, context }

/**
 * "json": one JSON document on stdout. "human": text on stdout. Agents are the main CLI users, so
 * JSON is the default whenever stdout is not a terminal; `--human` and `--json` force either.
 */
export type OutputMode = "json" | "human"

export const outputMode = (
  flags: { readonly json: boolean; readonly human: boolean },
  isTTY: boolean,
): Result.Result<OutputMode, Failure> =>
  flags.json && flags.human
    ? Result.fail(usage("--json and --human contradict each other.", "Give one of them."))
    : Result.succeed(flags.json ? "json" : flags.human ? "human" : isTTY ? "human" : "json")

/** Where a command's study ran: every JSON document and every text output says it. */
export type RanIn =
  | { readonly place: "app"; readonly tab: string; readonly note: string }
  | { readonly place: "headless"; readonly reason: Headless["reason"]; readonly note: string }

export interface Output {
  readonly json: boolean
  /** Say where the study runs: a line of text now, and `ranIn` in the JSON document. */
  readonly ranIn: (where: RanIn) => void
  /** One line of advice: text now, and `hint` in the JSON document. */
  readonly hint: (line: string) => void
  /** Human text on stdout (suppressed in JSON mode), each feature named with its handle. */
  readonly text: (line: string) => void
  /**
   * Name features in text by the study's handles from now on: "the left hole in the base
   * (hole1)". Commands call it once their study is open.
   */
  readonly nameFrom: (snapshot: () => StudySnapshot) => void
  /** `line` with every feature it names followed by its handle. */
  readonly named: (line: string) => string
  /** Progress and notes on stderr, both modes. */
  readonly note: (line: string) => void
  /** The one JSON document of a JSON-mode run. */
  readonly result: (value: object) => void
}

export const output = (mode: OutputMode): Output => {
  let snapshot: (() => StudySnapshot) | null = null
  const extra: { ranIn?: RanIn; hint?: string } = {}
  const named = (line: string): string => {
    const g = snapshot?.().geometry
    return g?.status === "loaded" ? withHandles(line, featureHandles(g)) : line
  }
  return {
    json: mode === "json",
    ranIn: (ran) => {
      extra.ranIn = ran
      if (mode === "human") process.stdout.write(`${ran.note}\n`)
    },
    text: (line) => {
      if (mode === "human") process.stdout.write(`${named(line)}\n`)
    },
    hint: (line) => {
      extra.hint = line
      if (mode === "human") process.stdout.write(`${line}\n`)
    },
    nameFrom: (source) => {
      snapshot = source
    },
    named,
    note: (line) => process.stderr.write(`${line}\n`),
    result: (value) => {
      if (mode !== "json") return
      process.stdout.write(`${JSON.stringify({ ...value, ...extra }, null, 2)}\n`)
    },
  }
}

/** The error a failure reports, with its context in the message as JSON readers see it. */
export const failureError = (failure: Failure): LoadpathError =>
  failure.kind === "tool" && failure.context !== undefined
    ? withMessage(failure.error, `${failure.context}: ${failure.error.message}`)
    : failure.error

/** Print a failure the same way in both modes and return its exit code. */
export const report = (out: Output, failure: Failure): number => {
  if (out.json) {
    out.result({ ok: false, error: errorReply(failureError(failure)) })
  } else {
    const context = failure.kind === "tool" ? failure.context : undefined
    process.stderr.write(`${out.named(formatError(failure.error, context))}\n`)
  }
  return failure.kind === "usage" ? EXIT.usage : EXIT.failed
}

type Options = NonNullable<ParseArgsConfig["options"]>

/** The flags every command with a JSON document takes. */
const OUTPUT_FLAGS = {
  json: { type: "boolean", default: false },
  human: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} as const satisfies Options

type Parsed<O extends Options> = ReturnType<
  typeof parseArgs<{ options: O; allowPositionals: true; args: string[] }>
>

export const parse = <O extends Options>(
  argv: readonly string[],
  options: O,
  command: string,
): Result.Result<Parsed<O>, Failure> => {
  try {
    return Result.succeed(parseArgs({ args: [...argv], options, allowPositionals: true }))
  } catch (error) {
    const message = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)
    return Result.fail(usage(message, `Run \`loadpath ${command} --help\` for the usage.`))
  }
}

/** The output for argv before it is parsed, so an argument error is reported in the right mode. */
export const outputFor = (argv: readonly string[]): Output => {
  const json = argv.includes("--json")
  const human = argv.includes("--human")
  return output(human || (process.stdout.isTTY === true && !json) ? "human" : "json")
}

/** The flag of every command that solves: work in this process, never in the app. */
export const HEADLESS_FLAG = {
  headless: { type: "boolean", default: false },
} as const satisfies Options

export type Started<O extends Options> =
  | { readonly done: number }
  | {
      readonly done: null
      readonly out: Output
      readonly values: Parsed<O & typeof OUTPUT_FLAGS>["values"]
      readonly positionals: readonly string[]
    }

/**
 * Parse a command's arguments plus --json, --human and --help, and pick the output. Help and
 * argument errors are handled here (`done` is the exit code); otherwise the command runs.
 */
export const start = <O extends Options>(
  argv: readonly string[],
  options: O,
  command: string,
  help: string,
): Started<O> => {
  const isTTY = process.stdout.isTTY === true
  const fallback = outputFor(argv)
  const args = parse(argv, { ...options, ...OUTPUT_FLAGS }, command)
  if (Result.isFailure(args)) return { done: report(fallback, args.failure) }
  const { values, positionals } = args.success
  const flags = values as {
    readonly json?: boolean
    readonly human?: boolean
    readonly help?: boolean
  }
  const mode = outputMode({ json: flags.json === true, human: flags.human === true }, isTTY)
  if (Result.isFailure(mode)) return { done: report(fallback, mode.failure) }
  if (flags.help === true) {
    process.stdout.write(`${help}\n`)
    return { done: EXIT.ok }
  }
  return {
    done: null,
    out: output(mode.success),
    values: values as Parsed<O & typeof OUTPUT_FLAGS>["values"],
    positionals,
  }
}

/**
 * Who a change made from the command line is credited to: a script, labelled with the name given
 * (`--author`), else "command line". Never a person: nothing here can tell a person from an agent
 * with a shell (a terminal can be faked), so the command line may not do what only a person may.
 * Never the OS account either: study files are shared (test/no-os-author.test.ts).
 */
export const scriptAuthor = (name?: string): AgentPortAuthor => ({
  kind: "script",
  name: name ?? COMMAND_LINE,
})

export const positiveInt = (
  value: string | undefined,
  flag: string,
  fallback: number,
): Result.Result<number, Failure> => {
  if (value === undefined) return Result.succeed(fallback)
  const n = Number(value)
  return Number.isInteger(n) && n > 0
    ? Result.succeed(n)
    : Result.fail(
        usage(
          `${flag} must be a whole number above 0, got "${value}".`,
          `Example: ${flag} ${fallback}`,
        ),
      )
}
