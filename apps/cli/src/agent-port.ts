import { AgentTokenMissing, AppNotRunning } from "@loadpath/contracts"
import { dirname } from "node:path"
import { type Os, currentOs } from "@loadpath/tools"
import { Result } from "effect"
import {
  type HealthProbe,
  agentTokenPlaces,
  askAgentToken,
  findAgentToken,
  loadpathIn,
  probeHealth,
  readAgentTokenFile,
} from "@loadpath/server"

/*
 * Finding the token of the agent server on a port, and when there is none, saying exactly why:
 * nothing listens; a Loadpath listens but left no token (Reconnect Agents writes it again); an
 * older Loadpath build that takes no token listens; or another program holds the port. `loadpath
 * mcp` and `loadpath doctor` both answer with this.
 */

export interface AgentPortEnv {
  /** The token folders, in the order `loadpath mcp` reads them. */
  readonly dirs: readonly string[]
  readonly os: Os
  readonly health: (port: number) => Promise<HealthProbe>
}

interface FoundToken {
  readonly token: string
  /** The token file, or the socket or pipe when the file is missing. */
  readonly from: string
  readonly via: "file" | "endpoint"
}

/**
 * The token, or why there is none: AgentTokenMissing when something listens on the port,
 * AppNotRunning when nothing does. Each error's message names what listens; its fix is one step.
 */
export type TokenLookup = Result.Result<FoundToken, AgentTokenMissing | AppNotRunning>

export const realAgentPortEnv = (dirs: readonly string[]): AgentPortEnv => ({
  dirs,
  os: currentOs(),
  health: probeHealth,
})

/**
 * Why agents could not get the token of the server on `port` without its file: the socket or pipe
 * that hands it out does not answer. Null when it does.
 */
export const backupProblem = async (port: number, env: AgentPortEnv): Promise<string | null> => {
  const file = await readAgentTokenFile(env.dirs, port)
  if (file === null) return null
  const dir = dirname(file.path)
  if ((await askAgentToken(dir, port, env.os)) !== null) return null
  const endpoint = env.os.agentEndpoint(dir, port)
  return endpoint.kind === "none" ? endpoint.why : `${endpoint.path} does not answer`
}

/** The token of the server on 127.0.0.1:`port`, or what is wrong and the one step that fixes it. */
export const lookUpToken = async (port: number, env: AgentPortEnv): Promise<TokenLookup> => {
  const found = await findAgentToken(env.dirs, port, env.os)
  if (found !== null)
    return Result.succeed({ token: found.entry.token, from: found.from, via: found.via })
  const address = `127.0.0.1:${port}`
  const places = agentTokenPlaces(env.dirs, port, env.os).join(", ")
  const probe = await env.health(port)
  if (probe.kind === "nothing")
    return Result.fail(
      new AppNotRunning({
        message: `Nothing is listening on ${address}, and there is no token for it in ${places}.`,
        fix: "Open the Loadpath desktop app, or run `loadpath serve`.",
      }),
    )
  const listener = env.os.listeningProcess(port)
  const named = listener === null ? null : `${listener.command} (PID ${listener.pid})`
  const who = named ?? "A process"
  const loadpath = loadpathIn(probe)
  if (loadpath === "token")
    return Result.fail(
      new AgentTokenMissing({
        message: `${who} is listening on ${address} as a Loadpath agent server, but its token is in none of ${places}.`,
        fix: "In Loadpath, choose Reconnect Agents (in the app menu, or the agent menu in the title bar); it writes the token again. A Loadpath without that item: quit it and open it again.",
      }),
    )
  if (loadpath === "beforeTokens")
    return Result.fail(
      new AgentTokenMissing({
        message: `${who} is listening on ${address}, but it is a Loadpath build from before agent tokens: it never writes a token, so this version of \`loadpath mcp\` cannot connect to it.`,
        fix: `Quit ${named ?? "that Loadpath"} and open the current Loadpath build.`,
      }),
    )
  return Result.fail(
    new AgentTokenMissing({
      message: `${who} holds ${address}, and it is not a Loadpath agent server (GET /health answered ${probe.status}).`,
      fix: "Quit it, then restart Loadpath; or run `loadpath serve --port <free port>` and connect to that port.",
    }),
  )
}
