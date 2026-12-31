import { appendFile, copyFile, mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { Result, Schema } from "effect"
import { EXAMPLES_DIR, type Task } from "./task.ts"

/*
 * One task's Loadpath: a fresh folder holding the task's part, `loadpath mcp --headless` started
 * there (mirroring the study to final-study.json after every change), and every tool call made
 * through it logged with its time. Both runners drive a task through this, so the scripted runner
 * and an external agent are counted and graded the same way.
 */

const LOADPATH_BIN = join(import.meta.dirname, "..", "..", "apps", "cli", "bin", "loadpath.js")

export const SNAPSHOT_FILE = "final-study.json"
export const CALLS_FILE = "calls.jsonl"

/** Tools whose time is solver time: they mesh and solve, or wait for a solve. */
const SOLVE_TOOLS: ReadonlySet<string> = new Set(["study_run", "study_sweep", "results_summary"])

/** `loadpath mcp --headless` in a study folder, mirroring the study to final-study.json. */
export const loadpathServer = (
  workDir: string,
  extraArgs: readonly string[] = [],
): { readonly command: string; readonly args: readonly string[] } => ({
  command: process.execPath,
  args: [
    LOADPATH_BIN,
    "mcp",
    "--headless",
    "--workdir",
    workDir,
    "--snapshot-out",
    join(workDir, SNAPSHOT_FILE),
    ...extraArgs,
  ],
})

export const CallRecordSchema = Schema.Struct({
  tool: Schema.String,
  /** What it was called with; absent in calls logged before arguments were. */
  args: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  isError: Schema.Boolean,
  ms: Schema.Finite,
  /**
   * The errors study_check reported at this call, for a study_check and for a refused study_run
   * or study_sweep; null for other calls. The harness asks study_check in JSON, uncounted.
   */
  checkErrors: Schema.NullOr(Schema.Finite),
})
export type CallRecord = typeof CallRecordSchema.Type

/** Calls that solve: when one is refused, study_check says whether setup errors refused it. */
const RUN_TOOLS: ReadonlySet<string> = new Set(["study_run", "study_sweep"])

const decodeChecked = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      problems: Schema.Array(Schema.Struct({ severity: Schema.Literals(["error", "warning"]) })),
    }),
  ),
)

interface CallReply {
  readonly isError: boolean
  /** The text blocks of the reply, joined. */
  readonly text: string
  /** Pictures in the reply (results_render), base64. */
  readonly images: readonly { readonly data: string; readonly mimeType: string }[]
}

interface ServerDescription {
  readonly instructions: string
  readonly tools: readonly {
    readonly name: string
    readonly description: string
    readonly inputSchema: unknown
  }[]
}

export interface Tally {
  readonly calls: number
  readonly errors: number
  /** Seconds spent in calls that mesh and solve (study_run, study_sweep, results_summary). */
  readonly solveSeconds: number
}

export const tally = (calls: readonly CallRecord[]): Tally => ({
  calls: calls.length,
  errors: calls.filter((c) => c.isError).length,
  solveSeconds:
    Math.round(calls.filter((c) => SOLVE_TOOLS.has(c.tool)).reduce((s, c) => s + c.ms, 0) / 100) /
    10,
})

export interface TaskSession {
  readonly workDir: string
  call(tool: string, args: Readonly<Record<string, unknown>>): Promise<CallReply>
  /** The server's instructions and tools, as an MCP client shows them to a model; not a call. */
  describe(): Promise<ServerDescription>
  readonly calls: readonly CallRecord[]
  /** Stop the server; the snapshot file is written one last time first. */
  close(): Promise<void>
}

export interface SessionOptions {
  /** Author name for the study history. */
  readonly agentName: string
  /** How long study_run and study_sweep wait before answering "still running", seconds. */
  readonly waitSeconds: number
}

/** A fresh `workDir` holding only the task's part. */
export const prepareFolder = async (
  task: Pick<Task, "fixture">,
  workDir: string,
): Promise<void> => {
  await rm(workDir, { recursive: true, force: true })
  await mkdir(workDir, { recursive: true })
  await copyFile(join(EXAMPLES_DIR, task.fixture), join(workDir, task.fixture))
}

export const openSession = async (
  workDir: string,
  options: SessionOptions,
): Promise<TaskSession> => {
  const client = new Client({ name: "loadpath-evals", version: "1.0.0" })
  const server = loadpathServer(workDir, [
    "--wait",
    String(options.waitSeconds),
    "--agent-name",
    options.agentName,
  ])
  await client.connect(
    new StdioClientTransport({ ...server, args: [...server.args], cwd: workDir, stderr: "ignore" }),
  )
  const calls: CallRecord[] = []
  /** study_check's error count now, asked by the harness and not logged as a call. */
  const checkErrors = async (args: Readonly<Record<string, unknown>>): Promise<number | null> => {
    try {
      const result = await client.callTool({ name: "study_check", arguments: { ...args } })
      if (result.isError === true) return null
      const text = result.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
      const checked = decodeChecked(text)
      return Result.isSuccess(checked)
        ? checked.success.problems.filter((p) => p.severity === "error").length
        : null
    } catch {
      return null
    }
  }
  return {
    workDir,
    calls,
    call: async (tool, args) => {
      const started = performance.now()
      let reply: CallReply
      try {
        const result = await client.callTool(
          { name: tool, arguments: { ...args } },
          { timeout: (options.waitSeconds + 60) * 1000 },
        )
        reply = {
          isError: result.isError === true,
          text: result.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n"),
          images: result.content.flatMap((c) =>
            c.type === "image" ? [{ data: c.data, mimeType: c.mimeType }] : [],
          ),
        }
      } catch (error) {
        reply = {
          isError: true,
          text: error instanceof Error ? error.message : String(error),
          images: [],
        }
      }
      const ms = Math.round(performance.now() - started)
      const record: CallRecord = {
        tool,
        args,
        isError: reply.isError,
        ms,
        checkErrors:
          tool === "study_check"
            ? await checkErrors({ ...args, format: "json" })
            : RUN_TOOLS.has(tool) && reply.isError
              ? await checkErrors({ format: "json" })
              : null,
      }
      calls.push(record)
      await appendFile(join(workDir, CALLS_FILE), `${JSON.stringify(record)}\n`)
      return reply
    },
    describe: async () => ({
      instructions: client.getInstructions() ?? "",
      tools: (await client.listTools()).tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: t.inputSchema,
      })),
    }),
    close: () => client.close(),
  }
}
