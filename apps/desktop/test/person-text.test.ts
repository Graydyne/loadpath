import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, join } from "node:path"
import type { DESKTOP_IPC } from "@loadpath/contracts/desktop"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { notForPerson } from "../../../packages/contracts/test/person-text"
import {
  type Connections,
  clientStatuses,
  connectClient,
  disconnectClient,
  repairClients,
} from "../src/agent-connections.ts"
import { outcomeMessage } from "../src/command-link.ts"
import { startCore } from "../src/server.ts"
import { type UpdaterEvent, createUpdates } from "../src/updates/updates.ts"

/*
 * Everything main says to its own window, made to fail in the ways that have raw system errors and
 * paths in them: a person is shown neither. Every IPC entry is listed, so a new one that carries
 * words must say here what they are.
 */

/** Everything a value says: each string in it, however deep. */
const wordsIn = (value: unknown): readonly string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(wordsIn)
      : []

const statusOf = async (port: number, tokenDir: string, close = true) => {
  const workDir = tempDir()
  const logged: string[] = []
  const core = await startCore({
    workDir,
    samplesDir: workDir,
    connector: "loadpath",
    tools: {},
    allowedOrigins: [],
    agentPort: port,
    tokenDir,
    recoveryDir: join(workDir, "recovery"),
    printPdf: () => Promise.reject(new Error("No PDF printing in this test.")),
    paper: "A4",
    onAgentServer: () => undefined,
    log: (line) => logged.push(line),
  })
  const status = [core.agentServer(), await core.reconnectAgents()]
  if (close) await core.close()
  return { status, logged: logged.join("\n") }
}

/** A folder nothing can be written in, or the socket opened: no agent can get the token. */
const lockedFolder = () => {
  const dir = tempDir("loadpath-ud-")
  chmodSync(dir, 0o500)
  whenDone(() => chmodSync(dir, 0o700))
  return dir
}

/** A port another program holds. */
const takenPort = () =>
  new Promise<number>((done) => {
    const server = createServer((socket) => socket.destroy())
    whenDone(() => server.close())
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      done(typeof address === "object" && address !== null ? address.port : 0)
    })
  })

const agentServer = async () => [
  (await statusOf(0, lockedFolder())).status,
  (await statusOf(await takenPort(), tempDir())).status,
  // Not a port at all, and one kept for the system.
  (await statusOf(70_000, tempDir())).status,
  (await statusOf(1, tempDir())).status,
]

/** Agents' configs in a home of their own: unreadable, unwritable, and naming a lost connector. */
const connections = (): Connections => {
  const home = tempDir()
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(home, file)), { recursive: true })
    writeFileSync(join(home, file), text)
  }
  write(".gemini/settings.json", "{ not json")
  write(".codex/config.toml", "[mcp_servers.loadpath]\n")
  const gone = { mcpServers: { loadpath: { command: "/gone/My App/loadpath", args: ["mcp"] } } }
  write(".claude.json", JSON.stringify(gone))
  write(".cursor/mcp.json", "{}")
  chmodSync(join(home, ".cursor"), 0o500)
  whenDone(() => chmodSync(join(home, ".cursor"), 0o700))
  return {
    machine: { home, platform: "darwin", env: {}, applications: [] },
    launch: { command: join(home, "Loadpath.app/Contents/Resources/cli/loadpath"), args: ["mcp"] },
    transient: null,
  }
}

/** The update view after each kind of failure, checking, downloading and installing. */
const updates = async () => {
  const errors = [
    "ENOSPC: no space left on device, write '/Users/maya/Library/Caches/loadpath-updater/a.zip'",
    "EACCES: permission denied, rename '/Users/maya/a' -> '/Users/maya/b'",
    "net::ERR_INTERNET_DISCONNECTED",
    "net::ERR_SOMETHING_NEW",
    'Cannot find latest-mac.yml: HttpError: 404 "GET https://github.com/x"',
    "Code signature at URL file:///Users/maya/x did not pass validation",
  ]
  const views = await Promise.all(
    errors.map(async (message) => {
      const updater: { emit: (event: UpdaterEvent) => void } = { emit: () => undefined }
      const seen: unknown[] = []
      const made = createUpdates({
        running: "0.1.0",
        source: {
          kind: "on",
          connect: (listener) => {
            updater.emit = listener
            return {
              check: () => undefined,
              download: () => undefined,
              install: () => {
                throw new Error(message)
              },
            }
          },
        },
        clock: { now: () => 0, after: () => () => undefined },
        log: () => undefined,
        onChange: (view) => seen.push(view),
        holdRestart: () => Promise.resolve(null),
        beforeRestart: () => Promise.resolve(),
        skipped: () => null,
        skip: () => undefined,
      })
      const failed = made.check()
      updater.emit({ type: "error", message })
      const found = made.check()
      updater.emit({ type: "found", version: "0.2.0" })
      made.download()
      updater.emit({ type: "error", message })
      made.download()
      updater.emit({ type: "downloaded", version: "0.2.0" })
      return { failed: await failed, found: await found, restart: await made.restart(), seen }
    }),
  )
  expect(JSON.stringify(views).match(/"stage":"(download|install)"/g)?.length).toBeGreaterThan(6)
  return views
}

const NO_WORDS = () => null

/** What each entry can say to a person; NO_WORDS: what it carries is no sentence. */
const SAID: Readonly<Record<keyof typeof DESKTOP_IPC, () => unknown>> = {
  bootstrap: agentServer,
  agentServerChanged: agentServer,
  reconnectAgents: agentServer,
  agentClientsGet: () => {
    const c = connections()
    return [repairClients(c), clientStatuses(c)]
  },
  agentClientConnect: () => {
    const c = connections()
    return clientStatuses(c).map((s) => connectClient(c, s.client))
  },
  agentClientDisconnect: () => {
    const c = connections()
    return clientStatuses(c).map((s) => disconnectClient(c, s.client))
  },
  updateGet: updates,
  updateChanged: updates,
  updateRestart: updates,
  updateCheck: updates,
  openStepDialog: NO_WORDS,
  setTheme: NO_WORDS,
  fullScreenGet: NO_WORDS,
  fullScreenChanged: NO_WORDS,
  updateDismiss: NO_WORDS,
  updateDownload: NO_WORDS,
  updateSkip: NO_WORDS,
  updateCheckRequested: NO_WORDS,
  updateCheckHere: NO_WORDS,
  showInFolder: NO_WORDS,
  standardsChoose: NO_WORDS,
  standardsOpen: NO_WORDS,
  standardsReveal: NO_WORDS,
}

describe("what the desktop app says to a person", () => {
  it.each(Object.entries(SAID))("%s holds no path and no system error code", async (_, say) => {
    expect(wordsIn(await say()).flatMap(notForPerson)).toEqual([])
  })

  it("says nothing of a lost backup to the token, which agents do not need", async () => {
    // Its socket folder cannot be made: something else has its name.
    const dir = tempDir("loadpath-ud-")
    writeFileSync(join(dir, "ipc"), "")
    const { status, logged } = await statusOf(0, dir)
    expect(status).toEqual([
      expect.objectContaining({ state: "listening", problem: null }),
      expect.objectContaining({ state: "listening", problem: null }),
    ])
    expect(logged).toMatch(/Could not open the agent token socket /)
  })

  it("says what to do when agents cannot connect", async () => {
    const { status } = await statusOf(0, lockedFolder())
    expect(status[0]).toMatchObject({ problem: expect.stringMatching(/^Agents can't connect, /) })
  })

  it("names no path after installing the command but the link's own", () => {
    const link = "/Users/maya/.local/bin/loadpath"
    const old = "/Users/maya/Old Apps/Loadpath.app/Contents/Resources/cli/loadpath"
    const context = { home: "/Users/maya", onPath: true }
    for (const outcome of [
      { kind: "created", link },
      { kind: "repointed", link, previous: old },
      { kind: "unchanged", link },
      { kind: "refused", link, why: `${link} is already there.` },
    ] as const)
      expect(notForPerson(outcomeMessage(outcome, context).detail), outcome.kind).toEqual([])
  })
})
