import { type FSWatcher, watch } from "node:fs"
import { join } from "node:path"
import { type Os, currentOs } from "@loadpath/tools"
import { type TokenEndpoint, serveAgentToken } from "./agent-endpoint.ts"
import { agentTokenFile, readAgentToken, removeAgentToken, writeAgentToken } from "./agent-token.ts"

/*
 * A running agent server keeps its token where `loadpath mcp` looks, for as long as it runs: the
 * file in `dir`, rewritten whenever it is missing or holds another token (a watch on the folder,
 * and a check every few seconds for what a watch misses), and the endpoint beside it, which needs
 * no file. Whatever fails is reported through `onProblem`; nothing is swallowed.
 */

export interface PublishOptions {
  readonly dir: string
  readonly port: number
  readonly token: string
  readonly os?: Os
  /** How often the file is checked besides the folder watch. Default 3000 ms. */
  readonly checkEveryMs?: number
  /** What is wrong whenever that changes; null once all is well again. */
  readonly onProblem: (problem: TokenProblem | null) => void
  /** A file found missing or changed and written again, in a sentence (for the log). */
  readonly onRepair?: (what: string) => void
}

export interface TokenProblem {
  /** In a sentence, naming the file or socket and why. */
  readonly message: string
  /** Neither the file nor the socket has the token: no agent can connect. */
  readonly lockedOut: boolean
}

export interface PublishedToken {
  /** The token file's path. */
  readonly file: string
  /** What is wrong now; null when agents find the token in both places. */
  readonly problem: () => TokenProblem | null
  /** Stop keeping the token, and take the file and endpoint away. */
  readonly close: () => Promise<void>
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const describe = (
  file: string,
  fileError: string | null,
  endpoint: string,
  endpointError: string | null,
): TokenProblem | null => {
  if (fileError !== null && endpointError !== null)
    return {
      message: `Agents cannot get the token: could not write ${file} (${fileError}) or open ${endpoint} (${endpointError}).`,
      lockedOut: true,
    }
  if (fileError !== null)
    return {
      message: `Could not write the agent token file ${file}: ${fileError}. Agents still get the token from ${endpoint}.`,
      lockedOut: false,
    }
  if (endpointError !== null)
    return {
      message: `Could not open the agent token socket ${endpoint}: ${endpointError}. Agents still read ${file}.`,
      lockedOut: false,
    }
  return null
}

export const publishAgentToken = async (options: PublishOptions): Promise<PublishedToken> => {
  const { dir, port, token } = options
  const os = options.os ?? currentOs()
  const file = join(dir, agentTokenFile(port))
  const at = os.agentEndpoint(dir, port)
  const where = at.kind === "none" ? "a socket" : at.path
  let endpoint: TokenEndpoint | null = null
  let fileError: string | null = null
  let endpointError: string | null = null
  let reported: TokenProblem | null = null
  let watcher: FSWatcher | null = null
  let closed = false
  /** Read through a function: `close` flips it while a check awaits. */
  const isOpen = () => !closed
  /** Whether the file was ever in place: only then is writing it again a repair. */
  let kept = false

  const report = () => {
    const problem = describe(file, fileError, where, endpointError)
    if (problem?.message !== reported?.message) {
      reported = problem
      options.onProblem(problem)
    }
  }

  const keepFile = async () => {
    try {
      const found = await readAgentToken([dir], port)
      if (found?.token !== token || found.pid !== process.pid) {
        await writeAgentToken(dir, { port, token }, os)
        if (kept && !closed)
          options.onRepair?.(
            found === null
              ? `${file} was missing; wrote it again.`
              : `${file} held another token; wrote it again.`,
          )
      }
      fileError = null
      kept = true
    } catch (error) {
      fileError = why(error)
    }
  }

  const keepEndpoint = async () => {
    if (endpoint !== null) return
    try {
      endpoint = await serveAgentToken(dir, { port, token, pid: process.pid }, os)
      endpointError = null
    } catch (error) {
      endpointError = why(error)
    }
  }

  /** Watch the folder for the file going away; a folder that is gone is watched again later. */
  const keepWatching = () => {
    if (watcher !== null) return
    try {
      watcher = watch(dir, (_, name) => {
        if (name === null || name === agentTokenFile(port)) void check()
      })
      watcher.on("error", () => {
        watcher?.close()
        watcher = null
      })
    } catch {
      watcher = null
    }
  }

  // One check at a time; a request during one runs once more after it.
  let running: Promise<void> | null = null
  let again = false
  const check = (): Promise<void> => {
    if (closed) return Promise.resolve()
    if (running !== null) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await keepFile()
        await keepEndpoint()
        keepWatching()
      } while (again && isOpen())
      if (isOpen()) report()
    })().finally(() => {
      running = null
    })
    return running
  }

  await check()
  const timer = setInterval(() => void check(), options.checkEveryMs ?? 3000)
  timer.unref()

  return {
    file,
    problem: () => reported,
    close: async () => {
      closed = true
      clearInterval(timer)
      watcher?.close()
      await running
      await Promise.all([removeAgentToken(dir, port, token), endpoint?.close()])
    },
  }
}
