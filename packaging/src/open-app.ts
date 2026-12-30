/*
 * Open a packaged app as a test copy and check it: its window draws (LOADPATH_SCREENSHOT, which
 * then quits it), and an agent holding its token gets in on its own port. The one place the
 * release checks start an app (packaging/test/isolated-cli.test.ts).
 */
import { spawn } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { TestCopy } from "./isolated-cli.ts"

interface AppCheck {
  readonly name: "window" | "agent server"
  readonly ok: boolean
  readonly detail: string
}

/** GET /health of a desktop app (apps/server/src/server.ts). */
interface Health {
  readonly update?: { readonly running: string }
}

const POLL_MS = 100
/** How long an app asked to stop has before it is killed. */
const STOP_MS = 5_000

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** What the copy's own server says to an agent holding its token; throws why it says nothing. */
export const agentAnswer = async (copy: TestCopy): Promise<Health> => {
  const kept = readFileSync(join(copy.userData, `agent-token-${copy.port}`), "utf8")
  const { token } = JSON.parse(kept) as { token: string }
  const reply = await fetch(`http://127.0.0.1:${copy.port}/health`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(2_000),
  })
  if (reply.status !== 200) throw new Error(`its server answered ${reply.status}`)
  return (await reply.json()) as Health
}

/** Null when an agent gets in, else why not. */
const agentProblem = (copy: TestCopy): Promise<string | null> =>
  agentAnswer(copy).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )

export const openApp = async (
  copy: TestCopy,
  options: {
    readonly timeoutMs: number
    /** A container without a screen or Chromium's sandbox (root has no user namespaces there). */
    readonly headlessLinux?: boolean
  },
): Promise<readonly AppCheck[]> => {
  const shot = join(copy.userData, "window.png")
  const linux = options.headlessLinux === true
  const [file, args] = linux
    ? ["xvfb-run", ["-a", copy.file, ...copy.args, "--no-sandbox", "--disable-gpu"]]
    : [copy.file, copy.args]
  const child = spawn(file, args, {
    env: {
      ...copy.env,
      ...(linux ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
      LOADPATH_SCREENSHOT: shot,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")))
  const end = new Promise<string>((done) => {
    child.once("error", (error) => done(error.message))
    child.once("exit", (code, signal) =>
      done(code === null ? `ended by ${String(signal)}` : `exit ${code}`),
    )
  })
  const stop = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs)
  const kill = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs + STOP_MS)

  // Until an agent gets in, or the app has quit: then what it last answered says why not.
  let problem = await agentProblem(copy)
  while (problem !== null && (await Promise.race([end, sleep(POLL_MS)])) === undefined)
    problem = await agentProblem(copy)
  const ended = await end
  clearTimeout(stop)
  clearTimeout(kill)

  const bytes = existsSync(shot) ? statSync(shot).size : 0
  const said = output.trim().split("\n").slice(-4).join(" | ").slice(-600)
  return [
    {
      name: "window",
      ok: bytes > 0 && ended === "exit 0",
      detail:
        bytes > 0
          ? `the window opened and drew (${bytes} bytes), then ${ended}`
          : `no window: ${ended} ${said}`,
    },
    {
      name: "agent server",
      ok: problem === null,
      detail:
        problem === null
          ? `an agent with its token got in on its own port ${copy.port}`
          : `no agent got in on port ${copy.port}: ${problem} (${said})`,
    },
  ]
}
