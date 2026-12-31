import { join } from "node:path"
import { type AgentPortAuthor, AppVersionMismatch, tabsInOrder } from "@loadpath/contracts"
import { type Workspace, createSession, createWorkspace } from "@loadpath/server"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type AppWatch,
  type BridgedBackend,
  createMcpServer,
  sessionBackend,
} from "../src/index.ts"
import { example } from "./harness.ts"

/*
 * A session that began without the app: its first reply says so, and when the app opens later the
 * session moves there, in a tab of its own, but never with a study in hand that would be lost.
 */

const maya = { kind: "human", name: "Maya" } as const

/** A tab of `workspace` as the bridge gives it, without the socket (ws-backend.test.ts has that). */
const foundIn = (workspace: Workspace) => {
  const client = workspace.connect()
  const backend: BridgedBackend = {
    mode: "bridged",
    send: async (command, author) => {
      const reply = await client.execute(command, author)
      return reply.ok
        ? Result.succeed(reply.value)
        : Result.fail(
            new AppVersionMismatch({ message: reply.error.message, fix: reply.error.fix }),
          )
    },
    snapshot: async () => Result.succeed(client.session().snapshot()),
    selection: async () => Result.succeed(client.session().selection()),
    subscribe: client.subscribe,
    describe: () => "the app",
    close: async () => client.close(),
  }
  return {
    backend,
    takeTab: (author: AgentPortAuthor) => client.ownTab({ author, script: null, show: false }),
  }
}

const start = async () => {
  const session = createSession({ workDir: tempDir("loadpath-headless-") })
  whenDone(session.close)
  const workspace = createWorkspace({ workDir: tempDir("loadpath-app-") })
  whenDone(workspace.close)
  await workspace.execute({ cmd: "study.set", name: "Maya's bracket" }, maya)
  let answer: Awaited<ReturnType<AppWatch["look"]>> | "open" = null
  const app: AppWatch = {
    look: async () => (answer === "open" ? Result.succeed(foundIn(workspace)) : answer),
  }
  const server = createMcpServer({
    backend: sessionBackend(session, "/work", { reason: "no-answer", why: "it did not answer" }),
    app,
    version: "0.0.0-test",
  })
  const client = new Client({ name: "claude-code", version: "1" })
  let relisted = 0
  client.setNotificationHandler("notifications/tools/list_changed", () => {
    relisted += 1
  })
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
  await server.connect(serverEnd)
  await client.connect(clientEnd)
  whenDone(() => client.close())
  return {
    session,
    workspace,
    client,
    relisted: () => relisted,
    app: (next: typeof answer) => {
      answer = next
    },
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args }, { timeout: 120_000 })
      return r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n")
    },
  }
}

const tools = async (client: Client) => (await client.listTools()).tools.map((t) => t.name)

describe("a session without the app", () => {
  it("says so in its instructions and its first reply, with the reason, and not again", async () => {
    const s = await start()
    expect(s.client.getInstructions()).toContain(
      "This session works without the Loadpath app (it did not answer)",
    )
    const first = await s.call("study_snapshot", { format: "json" })
    expect(JSON.parse(first)).toMatchObject({
      app: expect.stringMatching(/without the Loadpath app \(it did not answer\).*Tell them so/),
    })
    expect(await s.call("study_snapshot")).not.toContain("without the Loadpath app")
  })

  it("moves to an app that opens while its study is empty, into a tab of its own", async () => {
    const s = await start()
    await s.call("study_snapshot")
    expect(await tools(s.client)).not.toContain("tabs")
    s.app("open")
    const mine = s.workspace.shown().snapshot()
    const reply = await s.call("geometry_import", { path: example("l-bracket") })
    expect(reply).toContain("The Loadpath app is open now, so this session moved there")
    expect(s.workspace.shown().snapshot()).toEqual(mine)
    expect(tabsInOrder(s.workspace.tabs())).toHaveLength(2)
    expect(s.workspace.sessions()[1]?.snapshot().geometry.status).toBe("loaded")
    expect(s.session.snapshot().geometry.status).toBe("none")
    expect(await tools(s.client)).toContain("tabs")
    expect(s.relisted()).toBe(1)
    expect(await s.call("study_snapshot")).not.toContain("moved there")
  }, 60_000)

  it("keeps a study in hand, says once how to carry on in the app, and moves with study_open", async () => {
    const s = await start()
    await s.call("geometry_import", { path: example("l-bracket") })
    s.app("open")
    const told = await s.call("study_check")
    expect(told).toContain("this study is not in it")
    expect(told).toContain("study_save")
    expect(await s.call("study_check")).not.toContain("this study is not in it")
    expect(s.session.snapshot().geometry.status).toBe("loaded")
    const file = join(tempDir("loadpath-carry-"), "carry.loadpath.json")
    await s.session.execute({ cmd: "study.save", path: file }, maya)
    // A copy is of the study in hand, so it is made here.
    await s.call("study_open", { copy: { to: "frequency" } })
    expect(tabsInOrder(s.workspace.tabs())).toHaveLength(1)
    await s.session.execute({ cmd: "study.save", path: file }, maya)
    expect(await s.call("study_open", { path: file })).toContain("moved there")
    expect(s.workspace.sessions()[1]?.snapshot().file).toBe(file)
  }, 60_000)

  it("never moves under a call still running", async () => {
    const s = await start()
    const importing = s.call("geometry_import", { path: example("l-bracket") })
    s.app("open")
    await Promise.all([importing, s.call("study_snapshot")])
    // Wherever the two went, they went together.
    const here = s.session.snapshot().geometry.status
    const there = s.workspace.sessions()[1]?.snapshot().geometry.status ?? "none"
    expect([here, there].toSorted()).toEqual(["loaded", "none"])
  }, 60_000)

  it("says when the app is another version, or agents are paused, and stays", async () => {
    const s = await start()
    await s.call("study_snapshot")
    s.app(Result.fail(new AppVersionMismatch({ message: "The app is older.", fix: "Update it." })))
    expect(await s.call("study_snapshot")).toContain("The app is older. Update it.")
    s.app("open")
    await s.workspace.execute({ cmd: "agents.pause", paused: true }, maya)
    expect(await s.call("study_snapshot")).toContain("paused agents")
    expect(tabsInOrder(s.workspace.tabs())).toHaveLength(1)
  })
})
