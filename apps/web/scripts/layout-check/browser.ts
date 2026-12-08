// agent-browser, one named session, through its --json output. No shell: arguments go to execFile
// as an array. The session's daemon and Chrome stop on close(); --idle-timeout stops them anyway if
// this process dies before it can close them.
import { execFile } from "node:child_process"

export class BrowserError extends Error {}

export interface Browser {
  readonly session: string
  /** Run one agent-browser command; throws BrowserError when it reports failure. */
  readonly cmd: (args: readonly string[]) => Promise<unknown>
  /** Several commands in one agent-browser call (no gap between, say, mouse down and up). */
  readonly batch: (commands: readonly (readonly string[])[]) => Promise<void>
  /** Evaluate an expression in the page and return its value. */
  readonly eval: (js: string) => Promise<unknown>
  readonly close: () => Promise<void>
}

interface Reply {
  readonly success: boolean
  readonly data: unknown
  readonly error: unknown
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null

const parseReply = (stdout: string): Reply | null => {
  try {
    const v: unknown = JSON.parse(stdout)
    // `batch` answers with one reply per command.
    if (Array.isArray(v)) {
      const failed: unknown = v.find((r: unknown) => !(isObject(r) && r.success === true))
      return {
        success: failed === undefined,
        data: v,
        error: isObject(failed) && "error" in failed ? failed.error : null,
      }
    }
    if (isObject(v) && "success" in v)
      return {
        success: v.success === true,
        data: "data" in v ? v.data : null,
        error: "error" in v ? v.error : null,
      }
  } catch {
    // not JSON: reported below with the raw text
  }
  return null
}

const run = (bin: string, args: readonly string[]): Promise<Reply> =>
  new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 },
      (err, stdout, stderr) => {
        const reply = parseReply(stdout)
        if (reply) return resolve(reply)
        if (err && "code" in err && err.code === "ENOENT")
          return reject(
            new BrowserError(
              `agent-browser not found at "${bin}". Install it (npm i -g agent-browser && agent-browser install) or pass --agent-browser <path>.`,
            ),
          )
        reject(
          new BrowserError(
            `agent-browser ${args.join(" ")}: ${(stderr || stdout || (err?.message ?? "")).trim()}`,
          ),
        )
      },
    )
  })

export const agentBrowser = (bin: string, session: string): Browser => {
  const base = ["--session", session, "--idle-timeout", "3m", "--json"]
  const cmd = async (args: readonly string[]): Promise<unknown> => {
    const reply = await run(bin, [...base, ...args])
    if (!reply.success) throw new BrowserError(`agent-browser ${args[0]}: ${String(reply.error)}`)
    return reply.data
  }
  const batch = async (commands: readonly (readonly string[])[]): Promise<void> => {
    const lines = commands.map((c) => {
      if (c.some((a) => /\s|"|'/.test(a)))
        throw new BrowserError(`batch arguments must be single words: ${JSON.stringify(c)}`)
      return c.join(" ")
    })
    await cmd(["batch", "--bail", ...lines])
  }
  return {
    session,
    cmd,
    batch,
    eval: async (js) => {
      const data = await cmd(["eval", js])
      return typeof data === "object" && data !== null && "result" in data ? data.result : undefined
    },
    close: async () => {
      await run(bin, [...base, "close"])
    },
  }
}
