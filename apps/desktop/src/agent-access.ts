import { type Server, type Socket, connect, createServer } from "node:net"

/*
 * "Let AI agents connect": while enabled, agents attach with
 * `loadpath mcp --connect 127.0.0.1:7878`. The listener on the fixed port is a TCP proxy in front
 * of a token-less core server on a random loopback port; proxying lets us count open agent
 * connections, which the core server does not report, and to hold agent traffic while the user
 * has paused agents: once a connection's WebSocket handshake is through, bytes from the agent
 * stay unread until resume. Replies and events to the agent keep flowing. The renderer's
 * token-gated server is a different listener and is never paused.
 */

export const AGENT_PORT = 7878

/** The wire shape the renderer decodes (AgentAccessSchema in apps/web desktop-bridge.ts). */
export interface AgentAccess {
  readonly enabled: boolean
  readonly port: number
  readonly listening: boolean
  readonly clients: number
  /** Agent requests are held until resumed. Not persisted; every launch starts unpaused. */
  readonly paused: boolean
  readonly error: string | null
}

type AgentState =
  | { readonly kind: "off" }
  | { readonly kind: "starting" }
  | { readonly kind: "listening"; readonly clients: number }
  | { readonly kind: "failed"; readonly error: string }

/** A token-less core server for agents; `RunningServer` from @loadpath/server fits. */
export interface AgentBackend {
  readonly port: number
  readonly close: () => Promise<void>
}

export interface AgentAccessOptions {
  /** Fixed loopback port agents connect to. */
  readonly port: number
  readonly startBackend: () => Promise<AgentBackend>
  readonly onChange: (status: AgentAccess) => void
}

export interface AgentAccessController {
  readonly status: () => AgentAccess
  /** Start or stop the listener; resolves with the status once it has settled. */
  readonly setEnabled: (enabled: boolean) => Promise<AgentAccess>
  readonly setPaused: (paused: boolean) => AgentAccess
  readonly close: () => Promise<void>
}

const toWire = (state: AgentState, port: number, paused: boolean): AgentAccess => ({
  enabled: state.kind !== "off",
  port,
  listening: state.kind === "listening",
  clients: state.kind === "listening" ? state.clients : 0,
  paused,
  error: state.kind === "failed" ? state.error : null,
})

const listenError = (error: unknown, port: number): string => {
  const code = (error as { code?: unknown } | null)?.code
  if (code === "EADDRINUSE") return `Port ${port} is in use by another app.`
  if (code === "EACCES") return `Not allowed to listen on port ${port}.`
  return `Could not listen on port ${port}: ${error instanceof Error ? error.message : String(error)}`
}

/** One proxied agent connection. */
interface Link {
  readonly client: Socket
  readonly upstream: Socket
  /** True once the server has answered (handshake done); only then is traffic held. */
  established: boolean
  held: boolean
}

const hold = (link: Link) => {
  if (link.held || !link.established) return
  link.held = true
  link.client.unpipe(link.upstream)
  link.client.pause()
}

const release = (link: Link) => {
  if (!link.held) return
  link.held = false
  link.client.pipe(link.upstream)
}

interface Running {
  readonly proxy: Server
  readonly links: Set<Link>
  readonly backend: AgentBackend
}

const listen = (server: Server, port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })

export const createAgentAccess = (options: AgentAccessOptions): AgentAccessController => {
  let state: AgentState = { kind: "off" }
  let running: Running | null = null
  let paused = false
  /** setEnabled calls run one after another, so start and stop never interleave. */
  let queue: Promise<unknown> = Promise.resolve()

  const status = () => toWire(state, options.port, paused)
  const set = (next: AgentState) => {
    state = next
    options.onChange(status())
  }
  const setClients = (clients: number) => {
    if (state.kind === "listening") set({ kind: "listening", clients })
  }

  const start = async () => {
    set({ kind: "starting" })
    const links = new Set<Link>()
    let backend: AgentBackend
    try {
      backend = await options.startBackend()
    } catch (error) {
      set({ kind: "failed", error: `Could not start the agent server: ${String(error)}` })
      return
    }
    const proxy = createServer((client) => {
      const link: Link = {
        client,
        upstream: connect(backend.port, "127.0.0.1"),
        established: false,
        held: false,
      }
      const { upstream } = link
      links.add(link)
      setClients(links.size)
      const drop = () => {
        client.destroy()
        upstream.destroy()
        if (links.delete(link)) setClients(links.size)
      }
      client.on("close", drop).on("error", drop)
      upstream.on("close", drop).on("error", drop)
      upstream.once("data", () => {
        link.established = true
        if (paused) hold(link)
      })
      client.pipe(upstream)
      upstream.pipe(client)
    })
    try {
      await listen(proxy, options.port)
    } catch (error) {
      await backend.close()
      set({ kind: "failed", error: listenError(error, options.port) })
      return
    }
    running = { proxy, links, backend }
    set({ kind: "listening", clients: 0 })
  }

  const stop = async () => {
    const current = running
    running = null
    if (current !== null) {
      await new Promise<void>((resolve) => {
        current.proxy.close(() => resolve())
        for (const link of current.links) link.client.destroy()
      })
      await current.backend.close()
    }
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

  const setPaused = (next: boolean): AgentAccess => {
    if (next !== paused) {
      paused = next
      for (const link of running?.links ?? []) {
        if (paused) hold(link)
        else release(link)
      }
      options.onChange(status())
    }
    return status()
  }

  return {
    status,
    setEnabled,
    setPaused,
    close: () => setEnabled(false).then(() => undefined),
  }
}
