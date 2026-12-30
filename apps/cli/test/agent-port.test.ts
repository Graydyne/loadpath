import { type Server, createServer } from "node:http"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { createSession, probeHealth, publishAgentToken, startServer } from "@loadpath/server"
import { currentOs, osFor } from "@loadpath/tools"
import { Result } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { type AgentPortEnv, type TokenLookup, lookUpToken } from "../src/agent-port.ts"

const failure = (lookup: TokenLookup) => {
  if (Result.isSuccess(lookup)) throw new Error(`found a token at ${lookup.success.from}`)
  return lookup.failure
}

/*
 * What `loadpath mcp` and `loadpath doctor` say about the agent port when no token is found, each
 * case against a real listener: the answer names what listens and the one step that fixes it.
 */

const dir = () => tempDir("loadpath-port-")
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((f) => f()))
})

/** An OS whose `lsof` names `command` with PID 4242 as the listener. */
const namedOs = (command: string) =>
  osFor("darwin", { run: () => ({ status: 0, output: `p4242\nc${command}\n` }) })

const envFor = (dirs: readonly string[], command = "Loadpath"): AgentPortEnv => ({
  dirs,
  os: { ...currentOs(), listeningProcess: namedOs(command).listeningProcess },
  health: probeHealth,
})

/** A Loadpath agent server (token required) on a free port; its token is published nowhere. */
const loadpathServer = async () => {
  const workDir = dir()
  const session = createSession({
    workDir,
    tools: {},
    recoveryDir: join(workDir, "recovery"),
    printPdf: () => Promise.reject(new Error("No PDFs here.")),
    paper: "A4",
  })
  const server = await startServer({
    session,
    port: 0,
    token: "secret",
    connector: null,
    actsAs: "agent",
  })
  cleanups.push(() => session.close())
  cleanups.push(() => server.close())
  return server.port
}

/** An HTTP server answering every request with `status` and `body`. */
const httpServer = async (status: number, body: string): Promise<number> => {
  const server: Server = createServer((_, res) => res.writeHead(status).end(body))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanups.push(() => new Promise((resolve) => server.close(resolve)))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  return address.port
}

describe("looking up the agent server's token", () => {
  it("finds it in the file, or at the socket when the file is gone", async () => {
    const [cli, app] = [dir(), dir()]
    const port = await loadpathServer()
    const published = await publishAgentToken({
      dir: app,
      port,
      token: "secret",
      onProblem: () => undefined,
    })
    cleanups.push(published.close)
    expect(await lookUpToken(port, envFor([cli, app]))).toEqual(
      Result.succeed({ token: "secret", from: join(app, `agent-token-${port}`), via: "file" }),
    )
  })

  it("names the Loadpath listening without a token, and says to choose Reconnect Agents", async () => {
    const port = await loadpathServer()
    const [cli, app] = [dir(), dir()]
    const lookup = failure(await lookUpToken(port, envFor([cli, app])))
    expect(lookup._tag).toBe("AgentTokenMissing")
    expect(lookup.message).toBe(
      `Loadpath (PID 4242) is listening on 127.0.0.1:${port} as a Loadpath agent server, but its token is in none of ${join(cli, `agent-token-${port}`)}, ${join(app, `agent-token-${port}`)}, ${join(cli, "ipc", `${port}.sock`)}, ${join(app, "ipc", `${port}.sock`)}.`,
    )
    expect(lookup.fix).toMatch(/^In Loadpath, choose Reconnect Agents/)
  })

  it("recognises a Loadpath build from before agent tokens, which takes none", async () => {
    const port = await httpServer(200, '{"ok":true}')
    expect(failure(await lookUpToken(port, envFor([dir()])))).toMatchObject({
      _tag: "AgentTokenMissing",
      message: expect.stringContaining("a Loadpath build from before agent tokens"),
      fix: "Quit Loadpath (PID 4242) and open the current Loadpath build.",
    })
  })

  it("says when the port belongs to another program", async () => {
    const port = await httpServer(404, "not here")
    expect(failure(await lookUpToken(port, envFor([dir()], "python3")))).toMatchObject({
      _tag: "AgentTokenMissing",
      message: `python3 (PID 4242) holds 127.0.0.1:${port}, and it is not a Loadpath agent server (GET /health answered 404).`,
    })
  })

  it("says nothing listens when the port is free", async () => {
    const port = await httpServer(200, "")
    await Promise.all(cleanups.splice(0).map((f) => f()))
    expect(failure(await lookUpToken(port, envFor([dir()])))).toMatchObject({
      _tag: "AppNotRunning",
      fix: "Open the Loadpath desktop app, or run `loadpath serve`.",
    })
  })
})
