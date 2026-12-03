import { spawn } from "node:child_process"
import { copyFile, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Result } from "effect"
import { type Outcome, evaluateAll } from "./check.ts"
import { readSnapshot } from "./snapshot.ts"
import { EXAMPLES_DIR, type Task } from "./task.ts"
import { type ToolCall, type Usage, parseTranscript } from "./transcript.ts"

/*
 * Running a task: a fresh folder holding the fixture, an MCP config that starts
 * `loadpath mcp --headless` there (mirroring the study to final-study.json), and an agent CLI
 * pointed at it. The agent is behind an interface so Claude Code, Codex or a scripted fake can
 * drive the same task.
 */

export interface McpServerSpec {
  readonly command: string
  readonly args: readonly string[]
}

export interface AgentRun {
  /** The agent's final message. */
  readonly answer: string
  /** Whatever the agent CLI printed, kept for reading transcripts. */
  readonly raw: string
  readonly costUsd: number | null
  readonly turns: number | null
  readonly usage: Usage | null
  /** Loadpath tool calls in order; empty when the agent CLI does not report them. */
  readonly toolCalls: readonly ToolCall[]
}

export interface AgentRunner {
  readonly name: string
  run(input: {
    readonly prompt: string
    readonly workDir: string
    readonly server: McpServerSpec
    readonly timeoutMs: number
  }): Promise<Result.Result<AgentRun, string>>
}

const LOADPATH_BIN = join(import.meta.dirname, "..", "..", "apps", "cli", "bin", "loadpath.js")

export const loadpathServer = (workDir: string, snapshotOut: string): McpServerSpec => ({
  command: process.execPath,
  args: [LOADPATH_BIN, "mcp", "--headless", "--workdir", workDir, "--snapshot-out", snapshotOut],
})

const runProcess = (
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> =>
  new Promise((done) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()))
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()))
    child.on("close", (code) => done({ code, stdout, stderr }))
    child.on("error", (error) => done({ code: null, stdout, stderr: `${stderr}${error.message}` }))
  })

/** Claude Code in print mode, limited to the Loadpath tools. */
export const claudeRunner = (options: { readonly model?: string } = {}): AgentRunner => ({
  name: "claude",
  run: async ({ prompt, workDir, server, timeoutMs }) => {
    const config = join(workDir, "mcp.json")
    await writeFile(config, JSON.stringify({ mcpServers: { loadpath: server } }, null, 2))
    const result = await runProcess(
      "claude",
      [
        "-p",
        prompt,
        "--mcp-config",
        config,
        "--strict-mcp-config",
        "--allowedTools",
        "mcp__loadpath",
        "--output-format",
        "stream-json",
        "--verbose",
        ...(options.model === undefined ? [] : ["--model", options.model]),
      ],
      workDir,
      timeoutMs,
    )
    if (result.code !== 0)
      return Result.fail(`claude exited ${String(result.code)}: ${result.stderr.slice(-2000)}`)
    const transcript = parseTranscript(result.stdout)
    if (Result.isFailure(transcript)) {
      return Result.fail(`claude printed no result: ${result.stdout.slice(-500)}`)
    }
    return Result.succeed({ ...transcript.success, raw: result.stdout })
  },
})

export interface TaskResult {
  readonly task: string
  readonly agent: string
  readonly ok: boolean
  readonly error: string | null
  readonly outcomes: readonly Outcome[]
  readonly answer: string
  readonly costUsd: number | null
  readonly turns: number | null
  readonly usage: Usage | null
  readonly toolCalls: readonly ToolCall[]
  readonly seconds: number
}

export const runTask = async (
  task: Task,
  runner: AgentRunner,
  outDir: string,
  timeoutMs = 15 * 60_000,
): Promise<TaskResult> => {
  const started = Date.now()
  const workDir = join(outDir, task.id)
  await mkdir(workDir, { recursive: true })
  await copyFile(join(EXAMPLES_DIR, task.fixture), join(workDir, task.fixture))
  const snapshotPath = join(workDir, "final-study.json")
  const base = { task: task.id, agent: runner.name }
  const finish = async (
    result: Omit<TaskResult, "task" | "agent" | "seconds">,
  ): Promise<TaskResult> => {
    const full = { ...base, ...result, seconds: Math.round((Date.now() - started) / 1000) }
    await writeFile(join(workDir, "result.json"), `${JSON.stringify(full, null, 2)}\n`)
    return full
  }
  const run = await runner.run({
    prompt: task.prompt,
    workDir,
    server: loadpathServer(workDir, snapshotPath),
    timeoutMs,
  })
  if (Result.isFailure(run)) {
    return finish({
      ok: false,
      error: run.failure,
      outcomes: [],
      answer: "",
      costUsd: null,
      turns: null,
      usage: null,
      toolCalls: [],
    })
  }
  await writeFile(join(workDir, "agent-output.jsonl"), run.success.raw)
  const { answer, costUsd, turns, usage, toolCalls } = run.success
  const snapshot = await readSnapshot(snapshotPath)
  if (Result.isFailure(snapshot)) {
    return finish({
      ok: false,
      error: snapshot.failure,
      outcomes: [],
      answer,
      costUsd,
      turns,
      usage,
      toolCalls,
    })
  }
  const outcomes = evaluateAll(task.checks, {
    snapshot: snapshot.success,
    answer,
  })
  return finish({
    ok: outcomes.every((o) => o.ok),
    error: null,
    outcomes,
    answer,
    costUsd,
    turns,
    usage,
    toolCalls,
  })
}
