import { type AppWatch, type WsBackend, wsBackend, wsUrl } from "@loadpath/mcp"
import { cliTokenDir, desktopTokenDir, readAgentToken } from "@loadpath/server"
import { currentOs } from "@loadpath/tools"
import { Result } from "effect"
import { lookUpToken, realAgentPortEnv } from "./agent-port.ts"
import {
  APP_START_TIMEOUT_MS,
  type AutoBackend,
  appLauncher,
  autoBackend,
  isCi,
} from "./app-launch.ts"
import { thisInstall } from "./install.ts"

/*
 * The one way this CLI connects to the app: `loadpath mcp` and every command that solves.
 */

export interface AppAddress {
  /** host:port, or "" for the newest server whose token file is live, else the app's port. */
  readonly address: string
  /** --token or LOADPATH_TOKEN; without one, the token kept for the port is looked up. */
  readonly token: string | undefined
}

/**
 * The app to drive and its token. A given address uses the token for its port (its file, else its
 * socket), looked up again at every connection; with none, the newest server whose token file is
 * live, else the app's default port. No token: the error says what listens and the fix.
 */
export const bridgeTo = async (
  { address, token }: AppAddress,
  connectTimeoutMs?: number,
): Promise<WsBackend> => {
  const dirs = [cliTokenDir(), desktopTokenDir()]
  const found = address === "" ? await readAgentToken(dirs) : null
  const url = wsUrl(address === "" ? `127.0.0.1:${found?.port ?? 7878}` : address)
  const port = Number(new URL(url).port || 80)
  return wsBackend({
    url,
    ...(connectTimeoutMs === undefined ? {} : { connectTimeoutMs }),
    token:
      token !== undefined && token !== ""
        ? () => Promise.resolve(Result.succeed({ token, source: "--token" }))
        : async () =>
            Result.map(await lookUpToken(port, realAgentPortEnv(dirs)), (lookup) => ({
              token: lookup.token,
              source: lookup.from,
            })),
  })
}

/** How long a look for a running app may take: it is on this computer. */
const LOOK_MS = 500

/** One look for a running app: the connection when one answers. */
const lookForApp = async (token: string | undefined) => {
  // Each look reads the newest token file again: an app opened meanwhile writes its own.
  const backend = await bridgeTo({ address: "", token }, LOOK_MS)
  return { backend, connected: await backend.connect() }
}

/** The app that answers, the installed one opened when none does, or why there is neither. */
export const appOrHeadless = (token: string | undefined): Promise<AutoBackend<WsBackend>> =>
  autoBackend({
    attempt: () => lookForApp(token),
    ci: isCi(process.env),
    launcher: appLauncher(currentOs(), thisInstall(), process.env),
    timeoutMs: APP_START_TIMEOUT_MS,
    pollMs: 250,
  })

/** For a headless MCP session: a look for an app that has opened since, opening none. */
export const watchForApp = (token: string | undefined): AppWatch => ({
  look: async () => {
    const { backend, connected } = await lookForApp(token)
    if (Result.isSuccess(connected))
      return Result.succeed({
        backend,
        takeTab: (author) => backend.ownTab({ author, script: null, show: false }),
      })
    await backend.close()
    return connected.failure._tag === "AppVersionMismatch" ? Result.fail(connected.failure) : null
  },
})
