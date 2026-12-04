import { mkdir } from "node:fs/promises"
import {
  type Paper,
  type PrintPdf,
  type RunningServer,
  type Session,
  type ToolPaths,
  createSession,
  newToken,
  removeAgentToken,
  startServer,
  writeAgentToken,
} from "@loadpath/server"

export interface CoreOptions {
  readonly workDir: string
  readonly tools: ToolPaths
  /** The renderer's origin (app://loadpath in production). */
  readonly allowedOrigins: readonly string[]
  /** Where the agent listener's token file goes: the app's userData folder. */
  readonly tokenDir: string
  /** Where copies of unsaved changes go: userData/recovery. */
  readonly recoveryDir: string
  /** Prints PDF reports (Electron's printToPDF). */
  readonly printPdf: PrintPdf
  /** The paper printed reports are laid out on, from the system's locale. */
  readonly paper: Paper
}

export interface Core {
  readonly session: Session
  /** The renderer's server: random port, gated by `token`. */
  readonly server: RunningServer
  readonly token: string
  /**
   * A second listener on the same session for agents (loopback), gated by its own per-launch
   * token. While it listens, the token and port are in `<tokenDir>/agent-token-<port>` (0600), where
   * `loadpath mcp` reads them; closing it removes the file.
   */
  readonly startAgentServer: (
    port: number,
    onClientsChanged: (clients: number) => void,
  ) => Promise<RunningServer>
  /** Cancel a run or sweep (its solver and mesher are gone when this settles), then stop serving. */
  readonly close: () => Promise<void>
}

/** One session for this launch, served to the renderer with a fresh per-launch token. */
export const startCore = async (options: CoreOptions): Promise<Core> => {
  await mkdir(options.workDir, { recursive: true })
  const session = createSession({
    workDir: options.workDir,
    tools: options.tools,
    recoveryDir: options.recoveryDir,
    printPdf: options.printPdf,
    paper: options.paper,
  })
  const token = newToken()
  const agentToken = newToken()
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
    startAgentServer: async (port, onClientsChanged) => {
      const agents = await startServer({
        session,
        port,
        host: "127.0.0.1",
        token: agentToken,
        onClientsChanged,
      })
      try {
        await writeAgentToken(options.tokenDir, { port: agents.port, token: agentToken })
      } catch (error) {
        await agents.close()
        throw error
      }
      return {
        ...agents,
        close: async () => {
          await removeAgentToken(options.tokenDir, agents.port, agentToken)
          await agents.close()
        },
      }
    },
    close: async () => {
      await session.execute({ cmd: "study.cancel" }, { kind: "human", name: "Loadpath" })
      await server.close()
    },
  }
}
