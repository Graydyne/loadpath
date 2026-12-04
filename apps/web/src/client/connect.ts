import { readDesktopBridge, type DesktopBridge } from "./desktop-bridge"
import { MockSessionClient } from "./mock/mock-session"
import type { SelectingClient } from "./session-client"
import { WsSessionClient } from "./ws-client"

/** Where to find the session, decided once from the URL and the desktop bridge. */
export type SessionTarget =
  | { readonly kind: "mock" }
  /** The desktop app's in-process server, or an explicit ?server=: never falls back to the mock. */
  | { readonly kind: "server"; readonly url: string; readonly token?: string }
  /** `loadpath serve` on the default port; the in-browser demo when it is not running. */
  | { readonly kind: "default" }

export function sessionTarget(
  search: { readonly mock?: boolean; readonly server?: string; readonly token?: string },
  bridge: DesktopBridge | null,
): SessionTarget {
  if (bridge !== null) return { kind: "server", url: bridge.server.url, token: bridge.server.token }
  if (search.mock === true) return { kind: "mock" }
  if (search.server !== undefined)
    return {
      kind: "server",
      url: search.server,
      ...(search.token === undefined ? {} : { token: search.token }),
    }
  return { kind: "default" }
}

export async function connectSession(target: SessionTarget): Promise<SelectingClient> {
  switch (target.kind) {
    case "mock":
      return new MockSessionClient({ reason: "requested" })
    case "server": {
      const ws = new WsSessionClient({
        url: target.url,
        ...(target.token === undefined ? {} : { token: target.token }),
      })
      // Keep the client even if the first attempt fails: it reconnects with backoff.
      await ws.connect().catch(() => ws.reconnect())
      return ws
    }
    case "default": {
      const ws = new WsSessionClient({ connectTimeoutMs: 900 })
      try {
        await ws.connect()
        return ws
      } catch {
        ws.close()
        return new MockSessionClient({ reason: "server-unreachable" })
      }
    }
  }
}

export { readDesktopBridge }
