import { randomBytes } from "node:crypto"
import { mkdir } from "node:fs/promises"
import {
  type RunningServer,
  type Session,
  type ToolPaths,
  createSession,
  startServer,
} from "@loadpath/server"

export interface CoreOptions {
  readonly workDir: string
  readonly tools: ToolPaths
  /** The renderer's origin (app://loadpath in production). */
  readonly allowedOrigins: readonly string[]
}

export interface Core {
  readonly session: Session
  /** The renderer's server: random port, gated by `token`. */
  readonly server: RunningServer
  readonly token: string
  /** A second, token-less listener on the same session for agents (loopback, random port). */
  readonly startAgentServer: () => Promise<RunningServer>
  readonly close: () => Promise<void>
}

/** One session for this launch, served to the renderer with a fresh per-launch token. */
export const startCore = async (options: CoreOptions): Promise<Core> => {
  await mkdir(options.workDir, { recursive: true })
  const session = createSession({ workDir: options.workDir, tools: options.tools })
  const token = randomBytes(32).toString("hex")
  const server = await startServer({
    session,
    port: 0,
    host: "127.0.0.1",
    token,
    allowedOrigins: options.allowedOrigins,
  })
  return {
    session,
    server,
    token,
    startAgentServer: () => startServer({ session, port: 0, host: "127.0.0.1" }),
    close: () => server.close(),
  }
}
