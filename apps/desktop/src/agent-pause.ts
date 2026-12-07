import type { AgentAccess } from "@loadpath/contracts/desktop"
import type { Session } from "@loadpath/server"

/*
 * "Let AI agents connect": while enabled, a core server on the fixed agent port serves the session,
 * gated by a per-launch token written to a file only the user can read, and agents attach with
 * `loadpath mcp`, which reads it. Pausing agents is
 * the session's `agents.pause` command, so a paused agent gets AgentsPaused on its next command.
 */

export { AGENT_PORT, type AgentAccess } from "@loadpath/contracts/desktop"

type AgentState =
  | { readonly kind: "off" }
  | { readonly kind: "starting" }
  | { readonly kind: "listening"; readonly clients: number }
  | { readonly kind: "failed"; readonly error: string }

/** `RunningServer` from @loadpath/server fits. */
interface AgentServer {
  readonly close: () => Promise<void>
}

export interface AgentAccessOptions {
  /** Fixed loopback port agents connect to. */
  readonly port: number
  /** Serve the session on `port`, reporting open WebSockets; rejects when it cannot listen. */
  readonly startServer: (
    port: number,
    onClientsChanged: (clients: number) => void,
  ) => Promise<AgentServer>
  readonly onChange: (status: AgentAccess) => void
}

export interface AgentAccessController {
  readonly status: () => AgentAccess
  /** Start or stop the listener; resolves with the status once it has settled. */
  readonly setEnabled: (enabled: boolean) => Promise<AgentAccess>
  readonly close: () => Promise<void>
}

const toWire = (state: AgentState, port: number): AgentAccess => ({
  enabled: state.kind !== "off",
  port,
  listening: state.kind === "listening",
  clients: state.kind === "listening" ? state.clients : 0,
  error: state.kind === "failed" ? state.error : null,
})

const listenError = (error: unknown, port: number): string => {
  const code = error instanceof Error && "code" in error ? error.code : undefined
  if (code === "EADDRINUSE") return `Port ${port} is in use by another app.`
  if (code === "EACCES") return `Not allowed to listen on port ${port}.`
  return `Could not listen on port ${port}: ${error instanceof Error ? error.message : String(error)}`
}

export const createAgentAccess = (options: AgentAccessOptions): AgentAccessController => {
  let state: AgentState = { kind: "off" }
  let running: AgentServer | null = null
  /** Counts starts, so a closing server's last client reports are ignored. */
  let generation = 0
  /** setEnabled calls run one after another, so start and stop never interleave. */
  let queue: Promise<unknown> = Promise.resolve()

  const status = () => toWire(state, options.port)
  const set = (next: AgentState) => {
    state = next
    options.onChange(status())
  }

  const start = async () => {
    set({ kind: "starting" })
    generation += 1
    const mine = generation
    try {
      running = await options.startServer(options.port, (clients) => {
        if (mine === generation && state.kind === "listening") set({ kind: "listening", clients })
      })
    } catch (error) {
      set({ kind: "failed", error: listenError(error, options.port) })
      return
    }
    set({ kind: "listening", clients: 0 })
  }

  const stop = async () => {
    const current = running
    running = null
    generation += 1
    await current?.close()
  }

  const setEnabled = (enabled: boolean): Promise<AgentAccess> => {
    const next = queue.then(async () => {
      if (enabled && state.kind !== "listening") {
        await stop()
        await start()
      } else if (!enabled && state.kind !== "off") {
        await stop()
        set({ kind: "off" })
      }
      return status()
    })
    queue = next.catch(() => undefined)
    return next
  }

  return { status, setEnabled, close: () => setEnabled(false).then(() => undefined) }
}

/** Pause or resume every agent on the session, as the person at this computer. */
export const pauseAgents = (session: Session, paused: boolean, person: string) =>
  session.execute({ cmd: "agents.pause", paused }, { kind: "human", name: person })

/** Calls `listener` with whether agents are paused, now and on every change; returns unsubscribe. */
export const followPaused = (session: Session, listener: (paused: boolean) => void) => {
  listener(session.snapshot().agents.paused)
  return session.subscribe((event) => {
    if (event.type === "agents.paused") listener(event.paused)
  })
}
