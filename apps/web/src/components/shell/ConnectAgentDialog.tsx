import { useEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { agentFoldersLine } from "@loadpath/contracts"
import { AGENT_CLIENTS } from "@loadpath/contracts/desktop"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { AGENT_PORT, type AgentClient, type AgentClientStatus } from "@/client/desktop-bridge"
import {
  loadAgentClients,
  reconnectAgents,
  setAgentConnected,
  useDesktop,
} from "@/state/desktop-store"
import { useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { cn } from "@/lib/utils"
import { Icon } from "../icon"
import type { LogoName } from "../icon/logos"

/**
 * Connect the agent you already use to Loadpath. Loadpath ships no agent and asks for no keys: the
 * agent starts `loadpath mcp`, which drives this app. In the desktop app each agent has a
 * Connect button that writes that into the agent's own settings (main's agent-connections.ts,
 * the same planner as `loadpath mcp setup`); in a browser, the command to run instead.
 */

const LOGO: Readonly<Record<AgentClient, LogoName>> = {
  claude: "claude-code",
  "claude-desktop": "claude-desktop",
  cursor: "cursor",
  codex: "codex",
  gemini: "gemini",
}

const LABEL: Readonly<Record<AgentClient, string>> = {
  claude: "Claude Code",
  "claude-desktop": "Claude Desktop",
  cursor: "Cursor",
  codex: "Codex",
  gemini: "Gemini CLI",
}

/** A path under the home folder as people write it: ~/.cursor/mcp.json. */
const tilde = (path: string): string => path.replace(/^\/(Users|home)\/[^/]+/, "~")

/** What the row says about the agent, after its name. */
const stateWords = (s: AgentClientStatus): { readonly text: string; readonly fail: boolean } => {
  if (s.state === "unreadable")
    return {
      text: `${tilde(s.problem ?? `${s.path} cannot be read`)}. Fix it or move it aside to connect.`,
      fail: true,
    }
  if (s.state === "broken") return { text: "Its Loadpath connector is gone", fail: true }
  if (s.state === "connected") return { text: "Connected", fail: false }
  return { text: s.found ? "Not connected" : "Not installed", fail: false }
}

function AgentRow({
  client,
  status,
  busy,
  children,
}: {
  client: AgentClient
  status: AgentClientStatus | null
  busy: boolean
  children?: ReactNode
}) {
  const words = status === null ? null : stateWords(status)
  return (
    <Item role="listitem" size="xs" className="px-0" aria-busy={busy || undefined}>
      <ItemMedia>
        <Icon name={LOGO[client]} size="md" />
      </ItemMedia>
      <ItemContent className="min-w-0 flex-row flex-wrap items-baseline gap-x-2 group-data-[size=xs]/item:gap-x-2">
        <ItemTitle className="shrink-0">{LABEL[client]}</ItemTitle>
        {words !== null && (
          <span
            className={cn("min-w-0 text-sm [overflow-wrap:anywhere]", words.fail && "text-fail")}
          >
            {words.text}
          </span>
        )}
      </ItemContent>
      <ItemActions>{children}</ItemActions>
    </Item>
  )
}

/** The Connect or Disconnect button for one agent; none for one that is absent or unreadable. */
function ConnectButton({
  status,
  busy,
  disabled,
  ref,
}: {
  status: AgentClientStatus
  busy: boolean
  disabled: boolean
  ref?: Ref<HTMLButtonElement> | undefined
}) {
  const { state, client } = status
  if (state === "unreadable" || (state === "none" && !status.found)) return null
  const connect = state !== "connected"
  return (
    <Button
      ref={ref}
      variant="outline"
      size="sm"
      className="min-w-24"
      disabled={disabled}
      aria-label={`${connect ? (state === "broken" ? "Repair" : "Connect") : "Disconnect"} ${LABEL[client]}`}
      onClick={() => void setAgentConnected(client, connect)}
    >
      {busy ? "Working…" : connect ? (state === "broken" ? "Repair" : "Connect") : "Disconnect"}
    </Button>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={copied ? "Copied" : `Copy the command for ${label}`}
      className="shrink-0"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      <Icon name={copied ? "check" : "copy"} size="sm" />
    </Button>
  )
}

/** The desktop app: each agent, whether it is connected, and the button that changes that. */
function DesktopAgents({ first }: { first: Ref<HTMLButtonElement> }) {
  const clients = useDesktop((s) => s.agentClients)
  const busy = useDesktop((s) => s.agentBusy)
  const said = useDesktop((s) => s.agentSaid)
  const statuses = new Map(clients?.clients.map((s) => [s.client, s]))
  // Focus from the keyboard lands on the first button there is.
  const firstWithButton = AGENT_CLIENTS.find((c) => {
    const s = statuses.get(c)
    return s !== undefined && s.state !== "unreadable" && (s.found || s.state !== "none")
  })
  return (
    <>
      <ItemGroup role="list" aria-label="Agents" className="gap-0">
        {AGENT_CLIENTS.map((client) => {
          const status = statuses.get(client) ?? null
          return (
            <AgentRow key={client} client={client} status={status} busy={busy === client}>
              {status !== null && (
                <ConnectButton
                  status={status}
                  busy={busy === client}
                  disabled={busy !== null}
                  {...(client === firstWithButton ? { ref: first } : {})}
                />
              )}
            </AgentRow>
          )
        })}
      </ItemGroup>
      <p
        role="status"
        className={cn("min-h-5 text-sm text-pretty", said?.ok === false && "text-fail")}
      >
        {said?.said}
      </p>
      {(clients?.repaired.length ?? 0) > 0 && (
        <p className="text-sm text-pretty">
          When it opened, Loadpath fixed how these agents start it. {clients?.repaired.join(" ")}
        </p>
      )}
    </>
  )
}

/** A browser: the command that connects each agent, to run in a terminal. */
function BrowserAgents() {
  return (
    <ItemGroup role="list" aria-label="Agents" className="gap-0">
      {AGENT_CLIENTS.map((client) => {
        const command = `loadpath mcp setup ${client}`
        return (
          <AgentRow key={client} client={client} status={null} busy={false}>
            <code className="num text-xs">{command}</code>
            <CopyButton text={command} label={LABEL[client]} />
          </AgentRow>
        )
      })}
    </ItemGroup>
  )
}

export function ConnectAgentDialog() {
  const open = useUi((s) => s.connectAgentOpen)
  const setOpen = useUi((s) => s.setOpen)
  const first = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const server = useDesktop((s) => s.agentServer)
  const desktop = useDesktop((s) => s.bridge !== null)
  const folders = useSession((s) => s.snapshot?.agentFolders ?? null)
  // Read the configs afresh each time it opens: the person may have installed an agent since.
  useEffect(() => {
    if (open) void loadAgentClients()
  }, [open])
  const status =
    server === null ? (
      <>
        Your agent finds this session through <code className="font-mono">loadpath serve</code> on{" "}
        <span className="tnum">127.0.0.1:{AGENT_PORT}</span>.
      </>
    ) : server.state === "listening" && server.problem === null ? (
      <>
        Your agent finds this app on <span className="tnum">127.0.0.1:{server.port}</span>.
      </>
    ) : server.state === "listening" ? (
      <span className="flex items-start justify-between gap-3">
        <span>{server.problem}</span>
        <Button variant="outline" size="sm" onClick={() => void reconnectAgents()}>
          Reconnect agents
        </Button>
      </span>
    ) : (
      <>
        Agents can’t connect right now. {server.error} Quit the app that uses it, then restart
        Loadpath.
      </>
    )
  return (
    <Dialog open={open} onOpenChange={(o) => setOpen("connectAgent", o)}>
      {/*
        Opened from the keyboard, focus lands on the first Connect or Disconnect. Opened by
        pointer or by the app, it lands on the dialog itself, so no ring shows until a key is
        pressed.
      */}
      <DialogContent
        className="sm:max-w-[520px]"
        initialFocus={(how) =>
          how === "keyboard"
            ? (first.current ?? true)
            : (body.current?.closest<HTMLElement>("[data-slot=dialog-content]") ?? true)
        }
      >
        <DialogHeader>
          <DialogTitle>Connect your agent</DialogTitle>
          <DialogDescription className="text-foreground">
            {desktop
              ? "Connect writes Loadpath into the agent's own settings, next to its other servers. Every change your agent makes shows up here with its name, and can be undone."
              : "Run the command for your agent in a terminal. Every change your agent makes shows up here with its name, and can be undone."}
          </DialogDescription>
        </DialogHeader>
        <div ref={body} className="flex flex-col gap-3">
          {desktop ? <DesktopAgents first={first} /> : <BrowserAgents />}
          <p className="text-sm text-pretty">{status}</p>
          {folders === null ? null : (
            <p className="text-sm text-pretty">{agentFoldersLine(folders)}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
