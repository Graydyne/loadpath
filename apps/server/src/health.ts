/*
 * What answers on a port, asked with `GET /health` and no token: how `loadpath mcp`, `loadpath
 * doctor` and the desktop app tell a Loadpath from another program.
 */

/** What `GET /health` without a token got from the port. */
export type HealthProbe =
  | { readonly kind: "nothing" }
  | { readonly kind: "answer"; readonly status: number; readonly body: string }

/** The words every token server answers a request without its token with. */
export const TOKEN_NEEDED = "This Loadpath server needs the token it was started with"

export const probeHealth = async (port: number, timeoutMs = 2000): Promise<HealthProbe> => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    return { kind: "answer", status: response.status, body: await response.text() }
  } catch {
    return { kind: "nothing" }
  }
}

/** The Loadpath that answered: one that wants its token, one from before tokens, or null: neither. */
export const loadpathIn = (probe: HealthProbe): "token" | "beforeTokens" | null => {
  if (probe.kind === "nothing") return null
  if (probe.status === 401 && probe.body.includes(TOKEN_NEEDED)) return "token"
  return probe.status === 200 && probe.body.includes('"ok":true') ? "beforeTokens" : null
}
