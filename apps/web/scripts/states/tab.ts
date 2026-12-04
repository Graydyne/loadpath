// One Chrome tab driven over the DevTools protocol. When its renderer goes (a crash, running out
// of memory, the target closing), every pending and later call fails at once with the reason,
// instead of each waiting out its timeout against a tab that will never answer.

export interface CdpEvent {
  readonly method: string
  readonly params: Record<string, unknown>
}

export interface Tab {
  /** Why the tab's renderer is gone, or null while it is alive. */
  readonly gone: string | null
  /** A CDP command's result. Rejects on a protocol error, after `ms`, or once the tab is gone. */
  send<T = Record<string, unknown>>(method: string, params?: object, ms?: number): Promise<T>
  /** Listen to the tab's CDP events; returns the unsubscribe. */
  onEvent(listener: (event: CdpEvent) => void): () => void
  close(): Promise<void>
}

/** The part of a WebSocket a tab uses. */
export interface CdpSocket {
  send(data: string): void
  addEventListener(type: "message", listener: (m: { data: unknown }) => void): void
  addEventListener(type: "close", listener: () => void): void
  close(): void
}

/** Events that mean the page target will not answer again. */
const GONE_EVENTS = new Set(["Inspector.detached", "Inspector.targetCrashed"])

export function createTab(
  socket: CdpSocket,
  closeTarget: () => Promise<void> = async () => {},
): Tab {
  let seq = 0
  let gone: string | null = null
  const pending = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  const listeners = new Set<(event: CdpEvent) => void>()
  const lose = (reason: string) => {
    if (gone !== null) return
    gone = reason
    for (const p of pending.values()) p.no(new Error(`tab gone: ${reason}`))
    pending.clear()
  }
  socket.addEventListener("message", (m) => {
    const d = JSON.parse(String(m.data)) as {
      id?: number
      result?: unknown
      error?: { message: string }
      method?: string
      params?: Record<string, unknown>
    }
    if (d.id !== undefined) {
      const p = pending.get(d.id)
      pending.delete(d.id)
      if (d.error) p?.no(new Error(d.error.message))
      else p?.ok(d.result ?? {})
    }
    if (!d.method) return
    const params = d.params ?? {}
    for (const l of listeners) l({ method: d.method, params })
    if (GONE_EVENTS.has(d.method))
      lose(typeof params.reason === "string" ? params.reason : "renderer crashed")
  })
  socket.addEventListener("close", () => lose("DevTools socket closed"))
  return {
    get gone() {
      return gone
    },
    send: <T>(method: string, params: object = {}, ms = 30_000) =>
      new Promise<T>((ok, no) => {
        if (gone !== null) return no(new Error(`tab gone: ${gone}`))
        const id = ++seq
        const timer = setTimeout(() => {
          pending.delete(id)
          no(new Error(`${method} timed out after ${ms / 1000} s`))
        }, ms)
        pending.set(id, {
          ok: (v) => {
            clearTimeout(timer)
            ok(v as T)
          },
          no: (e) => {
            clearTimeout(timer)
            no(e)
          },
        })
        socket.send(JSON.stringify({ id, method, params }))
      }),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: async () => {
      lose("closed")
      socket.close()
      await closeTarget()
    },
  }
}

/** Opens a new tab in the Chrome whose DevTools HTTP endpoint is on `port`, and connects to it. */
export async function openChromeTab(port: number): Promise<Tab> {
  const http = `http://127.0.0.1:${port}/json`
  const res = await fetch(`${http}/new?about:blank`, { method: "PUT" })
  if (!res.ok) throw new Error(`Chrome would not open a tab: ${res.status} ${await res.text()}`)
  const target = (await res.json()) as { id: string; webSocketDebuggerUrl: string }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok, no) => {
    ws.addEventListener("open", ok, { once: true })
    ws.addEventListener("error", () => no(new Error("could not connect to the new tab")), {
      once: true,
    })
  })
  return createTab(ws, async () => {
    // The tab may already be gone with its renderer; closing it is then a no-op.
    await fetch(`${http}/close/${target.id}`).catch(() => {})
  })
}

/** Loads `url` and waits (up to 10 s) for the document to finish loading. */
export async function navigate(tab: Tab, url: string): Promise<void> {
  await tab.send("Page.navigate", { url })
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100))
    const state = await evaluate(tab, "document.readyState").catch((err: Error) => {
      if (tab.gone !== null) throw err
      return ""
    })
    if (state === "complete") return
  }
}

/** Evaluates `expression` in the page (awaiting a promise) and returns its value. */
export async function evaluate<T = unknown>(tab: Tab, expression: string, ms?: number): Promise<T> {
  const r = await tab.send<{
    result?: { value?: T }
    exceptionDetails?: { exception?: { description?: string } }
  }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, ms)
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description ?? "evaluate failed")
  return r.result?.value as T
}
