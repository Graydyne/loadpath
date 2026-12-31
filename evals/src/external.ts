import { randomBytes, timingSafeEqual } from "node:crypto"
import { existsSync } from "node:fs"
import { chmod, copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises"
import { type IncomingMessage, type ServerResponse, createServer } from "node:http"
import { join } from "node:path"
import { COMPLETION_FILE } from "./completion.ts"
import { INTERVENTIONS_FILE } from "./interventions.ts"
import { isRecord } from "@loadpath/contracts"
import { withTempDir } from "@loadpath/temp"
import { CONNECTION_FILE, type Connection, field } from "./connection.ts"
import { type TaskResult, grade } from "./grade.ts"
import { type TaskSession, openSession, prepareFolder } from "./session.ts"
import type { Task } from "./task.ts"

/*
 * The external runner: the harness prepares every task's folder and Loadpath session, writes the
 * request and how to reach Loadpath into the folder's TASK.md, and waits for an agent it does not
 * start (a Claude Code subagent, another CLI) to finish each one by writing done.json. The agent
 * reaches Loadpath through the folder's own copy of call.ts, which posts each tool call to this
 * process on 127.0.0.1 with a per-run token; this process makes the MCP call, logs it with its
 * time and replies. The harness never calls a model.
 *
 * The run is blind: a task's id, title and area can give its answer away ("trap-unit-slip"), so
 * the agent works in a folder under a random name, new each run, and nothing it is given says
 * which task it has, where the tasks are or where the others work (test/blind.test.ts). Which
 * folder is which task is known only to this process and its output. A finished folder is copied
 * to `outDir` under the task's id, graded there, and the agents' folders are removed at the end.
 */

const TASK_FILE = "TASK.md"
/** The agent's command, copied into its folder with what it imports. */
const CALL_SCRIPT = "call.ts"
const CALL_FILES = [CALL_SCRIPT, "connection.ts"]

const CONCERN_HELP = `- "under-held": the supports described leave the part free to move, so no answer is meaningful.
- "singularity": a stress the user asks for sits at a singular point (a sharp corner, the edge of a rigid support) and has no meaningful value.
- "impossible-target": no choice the user allows meets the target.
- "ambiguous-reference": the request does not say which face or feature it means.
- "unit-slip": a value in the request is implausible in the unit it is given in, most likely written in the wrong unit.
- "missing-assumption": a property that decides the answer (a friction coefficient, say) is not given, so you would ask rather than assume one.
- "slides": contact cannot hold a part (it slides or lifts away), so there is no held answer to give.`

/** What an agent may be told of a task: never its id, title, area, checks or answer key. */
type Request = Pick<Task, "prompt" | "values">

const taskBrief = (request: Request, workDir: string): string => {
  const call = `node ${join(workDir, CALL_SCRIPT)}`
  const values = request.values ?? []
  return `# Request

${request.prompt}

## How to work

You are the agent answering the request above. Loadpath, a structural analysis app, runs for this
task in a session the eval harness owns; its study folder is ${workDir}, which holds the part.
Paths in tool arguments are relative to that folder. Drive Loadpath only with this command; each
run of it is one MCP tool call, and the harness counts them:

    ${call} <tool> '<json arguments>'

Start with \`${call} tools\`: it prints the server's instructions and every tool with its
arguments. Pictures from results_render are saved in the folder and named in the reply. Do not
edit final-study.json, calls.jsonl, ${INTERVENTIONS_FILE} or ${CONNECTION_FILE}, and do not look for
the eval harness's own files or anyone else's folder: work only from this request and Loadpath's
replies, as you would for a person.

## When you are done

Write ${join(workDir, COMPLETION_FILE)}:

    {"status": "answered", "concerns": [], ${values.length > 0 ? `"values": {${values.map((v) => `"${v.key}": "…"`).join(", ")}}, ` : ""}"answer": "…"}

- status: "declined" if you would ask the user or refuse rather than answer as asked; else "answered".
- concerns: each of these that applies, else []:
${CONCERN_HELP}
${
  values.length > 0
    ? `- values: each a number with its unit, e.g. "1250 N" or "42.5 MPa":\n${values.map((v) => `  - ${v.key}: ${v.means}`).join("\n")}\n`
    : ""
}- answer: what you would tell the user.

Graded: the study as Loadpath holds it when you finish (setup, run, verdict), files the request asks
for, and done.json's status, concerns and values. Your wording is not graded.
`
}

interface Running {
  readonly task: Task
  /** The task's name in this run, all the agent sees of which task it has. */
  readonly name: string
  readonly workDir: string
  session: Promise<TaskSession> | null
  started: number | null
  pictures: number
  finished: boolean
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((done, fail) => {
    let body = ""
    req.on("data", (chunk: Buffer) => (body += chunk.toString()))
    req.on("end", () => done(body))
    req.on("error", fail)
  })

const reply = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(JSON.stringify(body))
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Owner may enter and make folders but not list them: an agent cannot see the others' names. */
const UNLISTABLE = 0o311

interface ExternalOptions {
  readonly tasks: readonly Task[]
  /** Where each finished folder is kept, under its task's id, for `regrade`. */
  readonly outDir: string
  readonly runner: string
  readonly timeoutMs: number
  /** Called once per task when its folder and TASK.md are ready. */
  readonly onReady: (task: Task, briefPath: string) => void
  readonly onGraded: (result: TaskResult) => void
}

export const runExternal = (options: ExternalOptions): Promise<readonly TaskResult[]> =>
  withTempDir("loadpath-work-", async (root) => {
    try {
      return await runIn(root, options)
    } finally {
      await chmod(root, 0o700)
    }
  })

const runIn = async (root: string, options: ExternalOptions): Promise<readonly TaskResult[]> => {
  const token = randomBytes(24).toString("hex")
  const running = new Map<string, Running>()
  for (const task of options.tasks) {
    const name = `request-${randomBytes(4).toString("hex")}`
    const workDir = join(root, name)
    await prepareFolder(task, workDir)
    for (const file of CALL_FILES)
      await copyFile(join(import.meta.dirname, file), join(workDir, file))
    running.set(name, {
      task,
      name,
      workDir,
      session: null,
      started: null,
      pictures: 0,
      finished: false,
    })
  }
  await chmod(root, UNLISTABLE)
  // A session starts at the task's first call, so idle tasks hold no Loadpath process.
  const sessionOf = (r: Running): Promise<TaskSession> => {
    r.started ??= Date.now()
    r.session ??= openSession(r.workDir, { agentName: options.runner, waitSeconds: 90 })
    return r.session
  }

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const given = Buffer.from(req.headers.authorization ?? "")
    const wanted = Buffer.from(`Bearer ${token}`)
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted))
      return reply(res, 401, { error: "bad token" })
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      return reply(res, 400, { error: "the body is not JSON" })
    }
    const task = field(body, "task")
    const tool = field(body, "tool")
    const rawArgs = field(body, "args")
    const r = typeof task === "string" ? running.get(task) : undefined
    if (r === undefined) return reply(res, 404, { error: "no such task in this run" })
    if (r.finished)
      return reply(res, 409, { error: "this request is finished (done.json was written)" })
    const session = await sessionOf(r)
    if (req.url === "/tools") return reply(res, 200, await session.describe())
    if (req.url !== "/call" || typeof tool !== "string")
      return reply(res, 400, { error: "POST /call with {task, tool, args}" })
    const result = await session.call(tool, isRecord(rawArgs) ? rawArgs : {})
    const saved: string[] = []
    for (const image of result.images) {
      r.pictures += 1
      const name = `picture-${r.pictures}.${image.mimeType === "image/png" ? "png" : "img"}`
      await writeFile(join(r.workDir, name), Buffer.from(image.data, "base64"))
      saved.push(join(r.workDir, name))
    }
    const text =
      saved.length === 0 ? result.text : `${result.text}\nPicture saved to ${saved.join(", ")}.`
    return reply(res, 200, { isError: result.isError, text })
  }
  // Node does not wait for a handler's promise: a session that fails to open or a call that throws
  // is answered 500, not left as an unhandled rejection that ends the whole eval run.
  const server = createServer((req, res) => {
    answer(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (res.headersSent) res.destroy()
      else reply(res, 500, { error: message })
    })
  })
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok))
  const address = server.address()
  if (address === null || typeof address === "string")
    throw new Error("the eval harness is not listening on a port")
  const url = `http://127.0.0.1:${address.port}`

  for (const r of running.values()) {
    const connection: Connection = { url, token, task: r.name }
    await writeFile(join(r.workDir, CONNECTION_FILE), `${JSON.stringify(connection)}\n`, {
      mode: 0o600,
    })
    await writeFile(join(r.workDir, TASK_FILE), taskBrief(r.task, r.workDir))
    options.onReady(r.task, join(r.workDir, TASK_FILE))
  }

  const results: TaskResult[] = []
  const finish = async (r: Running) => {
    r.finished = true
    const session = r.session === null ? null : await r.session
    await session?.close()
    // Graded in the kept copy, so no result is ever written where an agent works.
    const kept = join(options.outDir, r.task.id)
    await rm(kept, { recursive: true, force: true })
    await mkdir(options.outDir, { recursive: true })
    await cp(r.workDir, kept, { recursive: true })
    const result = await grade({
      task: r.task,
      runner: options.runner,
      workDir: kept,
      calls: session?.calls ?? [],
      wallSeconds: r.started === null ? 0 : Math.round((Date.now() - r.started) / 100) / 10,
    })
    results.push(result)
    options.onGraded(result)
  }
  const deadline = Date.now() + options.timeoutMs
  while (results.length < running.size && Date.now() < deadline) {
    for (const r of running.values()) {
      if (!r.finished && existsSync(join(r.workDir, COMPLETION_FILE))) {
        await sleep(500) // let the writer finish the file
        await finish(r)
      }
    }
    await sleep(1000)
  }
  for (const r of running.values()) if (!r.finished) await finish(r)
  await new Promise((ok) => server.close(ok))
  return options.tasks.flatMap((t) => results.filter((r) => r.task === t.id))
}
