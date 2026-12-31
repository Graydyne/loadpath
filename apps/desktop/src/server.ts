import { mkdir } from "node:fs/promises"
import type { AgentServer } from "@loadpath/contracts/desktop"
import {
  type AppHost,
  type FolderLimits,
  type Paper,
  type PrintPdf,
  type RunningServer,
  type TokenProblem,
  type ToolPaths,
  type Trash,
  type Workspace,
  cliTokenDir,
  createWorkspace,
  loadpathIn,
  newToken,
  probeHealth,
  publishAgentToken,
  startServer,
} from "@loadpath/server"
import { sweepAbandoned } from "@loadpath/temp"
import { Effect } from "effect"

export interface CoreOptions {
  readonly workDir: string
  /** The bundled samples (LaunchConfig.samplesDir). */
  readonly samplesDir: string
  readonly tools: ToolPaths
  /** The renderer's origin (app://loadpath in production). */
  readonly allowedOrigins: readonly string[]
  /** The loopback port the agent server listens on (AGENT_PORT in the app). */
  readonly agentPort: number
  /** Where the agent server's token file goes: the app's userData folder. */
  readonly tokenDir: string
  /** Where copies of unsaved changes go: userData/recovery. */
  readonly recoveryDir: string
  /** Prints PDF reports (Electron's printToPDF). */
  readonly printPdf: PrintPdf
  /** The paper printed reports are laid out on, from the system's locale. */
  readonly paper: Paper
  /**
   * Moves a deleted project's files to the Trash (Electron's shell.trashItem). Every study is a
   * project in `workDir`, the projects folder, saved after every change.
   */
  readonly trash?: Trash
  /** Every change of the agent server's status after launch (title bar, log). */
  readonly onAgentServer: (status: AgentServer) => void
  /** One line for the app's log. */
  readonly log: (line: string) => void
  /** The command that starts this build's MCP connector (LaunchConfig.connector). */
  readonly connector: string
  /** The app's update, for app.update (the desktop app's own; tests leave it out). */
  readonly app?: AppHost
  /** The company standards file chosen in Settings (the preferences); null: found per study. */
  readonly standardsFile?: string | null
  /** The only folders agents may read and write in (environment, else preferences); none: no limit. */
  readonly agentFolders?: FolderLimits
}

export interface Core {
  /** The study tabs, one session each. */
  readonly workspace: Workspace
  /** The renderer's server: random port, gated by `token`. */
  readonly server: RunningServer
  readonly token: string
  /**
   * The second server on the same tabs, for agents: opened at launch, always, on loopback
   * behind its own token. While it listens, the token is kept in `<tokenDir>/agent-token-<port>`
   * (0600; written again if it goes missing) and handed out at `<tokenDir>/ipc/<port>.sock`, where
   * `loadpath mcp` looks. A taken port leaves the app running and says why here.
   */
  readonly agentServer: () => AgentServer
  /**
   * Reconnect Agents: close every agent connection with a reason, then listen again on the same
   * port with a new token, written to the file afresh. Resolves with the new status.
   */
  readonly reconnectAgents: () => Promise<AgentServer>
  /**
   * Cancel a run or sweep (its solver and mesher are gone when this settles), then stop serving;
   * the agent server's token file goes with it.
   */
  readonly close: () => Promise<void>
}

const listenError = (error: unknown, port: number): string => {
  const code = error instanceof Error && "code" in error ? error.code : undefined
  if (code === "EADDRINUSE") return `Port ${port} is in use by another app.`
  if (code === "EACCES") return `Not allowed to listen on port ${port}.`
  return `Loadpath could not use port ${port}.`
}

/** How long the program holding the port has to answer: it is on this computer, and launch waits. */
const PORT_ANSWER_MS = 500

/** Why agents cannot connect here, and what to do: whole sentences, shown as they are. */
const portProblem = async (error: unknown, port: number): Promise<string> => {
  const taken = error instanceof Error && "code" in error && error.code === "EADDRINUSE"
  // Only the token refusal is ours for certain: many programs answer /health with {"ok":true}.
  if (taken && loadpathIn(await probeHealth(port, PORT_ANSWER_MS)) === "token")
    return "Another copy of Loadpath is open, and agents connect to that one."
  return `${listenError(error, port)} Quit the app that uses it, then restart Loadpath.`
}

/** What agents connected when Reconnect Agents is chosen are told (at most 123 bytes). */
const RECONNECT_GOODBYE = "Loadpath restarted its agent server. Call the tool again to reconnect."

/**
 * What a person is told of a token problem. The token is kept in two places, a file and a socket,
 * and agents need one: with one gone they connect as ever, so only the log and `loadpath doctor`
 * say so.
 */
const LOCKED_OUT =
  "Agents can't connect, because Loadpath can't write in its settings folder. Check that the disk isn't full and that you may change that folder."
const told = (problem: TokenProblem | null): string | null =>
  problem?.lockedOut === true ? LOCKED_OUT : null

interface OpenAgentServer {
  readonly status: AgentServer
  readonly close: (goodbye?: string) => Promise<void>
}

/**
 * Serve `session` to agents on `port` with a fresh token and keep that token where agents look,
 * or say why not; never throws. A token problem after launch arrives through `onProblem`.
 */
const openAgentServer = async (
  served: { readonly workspace: Workspace; readonly connector: string },
  port: number,
  tokenDir: string,
  onProblem: (problem: string | null) => void,
  log: (line: string) => void,
): Promise<OpenAgentServer> => {
  const token = newToken()
  let agents: RunningServer
  try {
    agents = await startServer({ ...served, port, host: "127.0.0.1", token, actsAs: "agent" })
  } catch (error) {
    log(`agent server: ${error instanceof Error ? error.message : String(error)}`)
    return {
      status: { state: "failed", port, error: await portProblem(error, port) },
      close: () => Promise.resolve(),
    }
  }
  let opened = false
  const published = await publishAgentToken({
    dir: tokenDir,
    port: agents.port,
    token,
    onProblem: (next) => {
      log(`agent token: ${next?.message ?? "agents find it in both places again."}`)
      if (opened) onProblem(told(next))
    },
    onRepair: log,
  })
  opened = true
  return {
    status: {
      state: "listening",
      port: agents.port,
      problem: told(published.problem()),
    },
    close: async (goodbye) => {
      await published.close()
      await agents.close(goodbye)
    },
  }
}

/**
 * The study tabs of this launch, served to the renderer with a fresh per-launch token, and to
 * agents on `agentPort` with another.
 */
export const startCore = async (options: CoreOptions): Promise<Core> => {
  await mkdir(options.workDir, { recursive: true })
  // What sessions of an earlier launch that crashed or was killed left in the temp folder.
  Effect.runFork(sweepAbandoned())
  const workspace = createWorkspace(
    {
      workDir: options.workDir,
      samplesDir: options.samplesDir,
      tools: options.tools,
      recoveryDir: options.recoveryDir,
      printPdf: options.printPdf,
      paper: options.paper,
      standardsFile: options.standardsFile ?? null,
      ...(options.agentFolders === undefined ? {} : { agentFolders: options.agentFolders }),
      // The app's settings and token files, and the CLI's: never an agent's to read or write.
      guardedFolders: [options.tokenDir, cliTokenDir()],
      projects: options.trash === undefined ? {} : { trash: options.trash },
    },
    options.app,
  )
  const token = newToken()
  const server = await startServer({
    workspace,
    port: 0,
    host: "127.0.0.1",
    token,
    actsAs: "person",
    allowedOrigins: options.allowedOrigins,
    connector: options.connector,
  })
  // Assigned from the first open below; the problem callback only runs after that.
  let status: AgentServer
  const set = (next: AgentServer) => {
    status = next
    options.log(
      next.state === "failed"
        ? `agent server: ${next.error}`
        : `agent server on 127.0.0.1:${next.port}${next.problem === null ? "" : `: ${next.problem}`}`,
    )
  }
  const open = () =>
    openAgentServer(
      { workspace, connector: options.connector },
      options.agentPort,
      options.tokenDir,
      (problem) => {
        if (status.state !== "listening" || status.problem === problem) return
        set({ ...status, problem })
        options.onAgentServer(status)
      },
      options.log,
    )
  let agents = await open()
  set(agents.status)
  // Reconnects run one at a time, so two clicks never interleave a close and a listen.
  let queue: Promise<unknown> = Promise.resolve()
  return {
    workspace,
    server,
    token,
    agentServer: () => status,
    reconnectAgents: () => {
      const next = queue.then(async () => {
        await agents.close(RECONNECT_GOODBYE)
        agents = await open()
        set(agents.status)
        options.onAgentServer(status)
        return status
      })
      queue = next.catch(() => undefined)
      return next
    },
    close: async () => {
      const person = { kind: "human", name: "Loadpath" } as const
      await Promise.all(
        workspace.sessions().map((session) => session.execute({ cmd: "study.cancel" }, person)),
      )
      await queue
      await Promise.allSettled([agents.close(), server.close()])
      await workspace.close()
    },
  }
}
