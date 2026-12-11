import type { AgentClient, AgentClientStatus, AgentClients } from "@loadpath/contracts/desktop"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import type { DesktopBridge } from "../../src/client/desktop-bridge"
import { ConnectAgentDialog } from "../../src/components/shell/ConnectAgentDialog"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { useDesktop } from "../../src/state/desktop-store"
import { useUi } from "../../src/state/ui-store"

/*
 * Connect your agent, in the desktop app: every agent Loadpath can connect to, whether it is there
 * and connected, and one button that changes that through main (a stand-in bridge here that
 * records what was pressed). In a browser, the command to run instead.
 */

const noop = () => undefined

const status = (
  client: AgentClient,
  label: string,
  over: Partial<AgentClientStatus> = {},
): AgentClientStatus => ({
  client,
  label,
  found: true,
  state: "none",
  path: `/Users/maya/.${client}/config`,
  problem: null,
  ...over,
})

const LISTED: AgentClients = {
  clients: [
    status("claude", "Claude Code", { state: "connected" }),
    status("claude-desktop", "Claude Desktop"),
    status("cursor", "Cursor", { state: "broken" }),
    status("codex", "Codex", { found: false }),
    status("gemini", "Gemini CLI", {
      state: "unreadable",
      path: "/Users/maya/.gemini/settings.json",
      problem: "/Users/maya/.gemini/settings.json is not valid JSON",
    }),
  ],
  repaired: [],
}

const mount = async (listed: AgentClients | null) => {
  const pressed: string[] = []
  let now = listed
  const answer = (client: AgentClient, state: AgentClientStatus["state"]) => {
    now =
      now === null
        ? null
        : {
            ...now,
            clients: now.clients.map((s) => (s.client === client ? { ...s, state } : s)),
          }
    return Promise.resolve({
      clients: now?.clients ?? [],
      ok: true,
      said: "Quit and reopen Claude Desktop to connect.",
    })
  }
  const bridge: DesktopBridge | null =
    listed === null
      ? null
      : {
          version: 1,
          platform: "darwin",
          server: { url: "ws://127.0.0.1:7600/", token: "test" },
          agentServer: { state: "listening", port: 7878, problem: null },
          openStepDialog: () => Promise.resolve(null),
          pathForFile: () => "",
          setTheme: noop,
          fullScreen: { get: () => Promise.resolve(false), onChange: () => noop },
          agents: {
            onChange: () => noop,
            reconnect: () => Promise.resolve(null),
            clients: () => Promise.resolve(now),
            connect: (client) => {
              pressed.push(`connect ${client}`)
              return answer(client, "connected")
            },
            disconnect: (client) => {
              pressed.push(`disconnect ${client}`)
              return answer(client, "none")
            },
          },
          updates: {
            get: () => Promise.resolve(null),
            onChange: () => noop,
            restart: () => Promise.resolve(null),
            dismiss: noop,
            download: noop,
            skip: noop,
            check: () => Promise.resolve(null),
            onCheckRequested: () => noop,
            checkHere: noop,
          },
        }
  useDesktop.setState({
    bridge,
    agentServer: bridge?.agentServer ?? null,
    agentClients: null,
    agentSaid: null,
    agentBusy: null,
  })
  useUi.setState({ connectAgentOpen: true })
  onTestFinished(() => {
    useDesktop.setState({ bridge: null, agentServer: null, agentClients: null, agentSaid: null })
    useUi.setState({ connectAgentOpen: false })
  })
  await render(
    <TooltipProvider>
      <ConnectAgentDialog />
    </TooltipProvider>,
  )
  return pressed
}

const row = (name: string) => page.getByRole("listitem").filter({ hasText: name })

describe("Connect your agent in the desktop app", () => {
  it("lists every agent with where it stands, in plain words", async () => {
    await mount(LISTED)
    await expect.element(row("Claude Code").getByText("Connected", { exact: true })).toBeVisible()
    await expect
      .element(row("Claude Desktop").getByText("Not connected", { exact: true }))
      .toBeVisible()
    await expect.element(row("Cursor").getByText(/connector is gone/)).toBeVisible()
    await expect.element(row("Codex").getByText("Not installed", { exact: true })).toBeVisible()
    await expect
      .element(
        row("Gemini CLI").getByText(
          "~/.gemini/settings.json is not valid JSON. Fix it or move it aside to connect.",
          { exact: true },
        ),
      )
      .toBeVisible()
    // An absent agent and an unreadable file get no button; nothing is written for them.
    expect(page.getByRole("button", { name: /Codex$/ }).elements()).toHaveLength(0)
    expect(page.getByRole("button", { name: /Gemini CLI$/ }).elements()).toHaveLength(0)
  })

  it("connects an agent with one press and says what to do next", async () => {
    const pressed = await mount(LISTED)
    await page.getByRole("button", { name: "Connect Claude Desktop" }).click()
    expect(pressed).toEqual(["connect claude-desktop"])
    await expect.element(page.getByRole("status").getByText(/Quit and reopen/)).toBeVisible()
    await expect
      .element(row("Claude Desktop").getByText("Connected", { exact: true }))
      .toBeVisible()
    await expect
      .element(page.getByRole("button", { name: "Disconnect Claude Desktop" }))
      .toBeVisible()
  })

  it("repairs a broken entry and disconnects a connected one", async () => {
    const pressed = await mount(LISTED)
    await page.getByRole("button", { name: "Repair Cursor" }).click()
    await page.getByRole("button", { name: "Disconnect Claude Code" }).click()
    expect(pressed).toEqual(["connect cursor", "disconnect claude"])
  })

  it("says what it repaired at launch", async () => {
    await mount({
      ...LISTED,
      repaired: [
        "Cursor: its Loadpath entry named a connector that is gone (/Volumes/Loadpath/…); it now starts this app's.",
      ],
    })
    await expect
      .element(page.getByText(/When it opened, Loadpath fixed .*Cursor: its Loadpath entry/))
      .toBeVisible()
  })
})

describe("Connect your agent in a browser", () => {
  it("gives the command for each agent instead of a button", async () => {
    await mount(null)
    await expect
      .element(row("Claude Code").getByText("loadpath mcp setup claude", { exact: true }))
      .toBeVisible()
    await expect
      .element(row("Gemini CLI").getByText("loadpath mcp setup gemini", { exact: true }))
      .toBeVisible()
    expect(page.getByRole("button", { name: /^Connect / }).elements()).toHaveLength(0)
  })
})
