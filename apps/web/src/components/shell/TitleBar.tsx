import { Ellipsis, Moon, Pause, Play, Redo2, Search, Sun, Undo2 } from "lucide-react"
import type { ReactNode } from "react"
import { ActionMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Spinner } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { COMMANDS, runCommand, startAgentDemo, useCommandContext } from "@/lib/commands"
import { agentStatus } from "@/lib/agent-status"
import { shortcutLabel } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"
import { titleBarInset } from "@/lib/window-chrome"
import { geometryName, studyName } from "@/lib/study-view"
import { setAgentAccess, setAgentsPaused, useDesktop } from "@/state/desktop-store"
import { exec, getClient, useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { Logo } from "@/components/brand/Logo"
import { AgentGlyph } from "../icons"
import { ConnectAgentDialog } from "./ConnectAgentDialog"

function IconAction({
  label,
  shortcut,
  onClick,
  disabled,
  children,
}: {
  label: string
  shortcut?: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        disabled={disabled ?? false}
        onClick={onClick}
        className="text-dim hover:text-foreground"
      >
        {children}
      </Button>
    </Tip>
  )
}

/**
 * A dot and a word; the dot alone is never the only cue. A healthy connection is the normal case
 * and says nothing; the bar speaks up only when there is something to know.
 */
function ConnectionStatus() {
  const status = useSession((s) => s.status)
  if (status.state === "connected") return null
  const c =
    status.state === "mock"
      ? {
          dot: "bg-faint",
          text: "Sample session",
          tip:
            status.reason === "server-unreachable" ? (
              <>
                No Loadpath server answered, so this is an in-browser sample session with simulated
                results. Start <code className="font-mono">loadpath serve</code> and reload to work
                on your own parts.
              </>
            ) : (
              "In-browser sample session with simulated results (?mock=1)."
            ),
        }
      : status.state === "connecting"
        ? { dot: "bg-faint", text: "Connecting…", tip: `Looking for ${status.url}.` }
        : status.state === "reconnecting"
          ? {
              dot: "bg-warn",
              text: "Reconnecting…",
              tip: `Lost ${status.url}. Retry ${status.attempt} in a moment; click to retry now.`,
            }
          : { dot: "bg-fail", text: "Offline", tip: `${status.reason} Click to retry now.` }
  const retryable = status.state === "reconnecting" || status.state === "offline"
  return (
    <Tip label={c.text} detail={c.tip}>
      <Button
        variant="ghost"
        size="sm"
        className="text-dim"
        onClick={retryable ? () => getClient()?.reconnect() : undefined}
      >
        {status.state === "connecting" || status.state === "reconnecting" ? (
          <Spinner label={c.text} />
        ) : (
          <span className={cn("size-1.5 rounded-full", c.dot)} aria-hidden />
        )}
        {c.text}
      </Button>
    </Tip>
  )
}

/**
 * The external agent: who it is, whether it is working, and whether it is paused. Loadpath has no
 * agent of its own; this only watches and controls yours.
 */
function AgentStatus() {
  const snap = useSession((s) => s.snapshot)
  const agentWorking = useSession((s) => s.agentWorking)
  const focus = useSession((s) => s.agentFocus)
  const kind = useSession((s) => s.clientKind)
  const desktop = useDesktop((s) => s.bridge) !== null
  const access = useDesktop((s) => s.agentAccess)
  const setUi = useUi((s) => s.set)
  const paused = snap?.agents.paused ?? access?.paused ?? false
  const recent =
    focus?.author.name ??
    snap?.history.findLast((h) => h.author.kind === "agent")?.author.name ??
    null
  const status = agentStatus({
    connected: (snap?.agents.connected ?? []).map((a) => a.name),
    recent,
    paused,
    working: agentWorking,
    offer:
      kind === "mock" ? "demo" : desktop && !(access?.listening ?? false) ? "turn-on" : "connect",
  })
  const setPaused = (p: boolean) =>
    snap ? void exec({ cmd: "agents.pause", paused: p }) : void setAgentsPaused(p)

  const items: MenuEntry[] = [
    {
      label: paused ? "Resume agents" : "Pause agents",
      icon: paused ? <Play /> : <Pause />,
      onSelect: () => setPaused(!paused),
    },
    {
      label: "Connect an agent…",
      icon: <AgentGlyph />,
      onSelect: () => setUi({ connectAgentOpen: true }),
      separatorBefore: true,
    },
    ...(desktop
      ? [
          {
            label: "Let AI agents connect",
            checked: access?.enabled ?? false,
            onSelect: () => void setAgentAccess(!(access?.enabled ?? false)),
          },
        ]
      : []),
    ...(kind === "mock"
      ? [
          {
            label: "Replay agent session",
            icon: <AgentGlyph />,
            onSelect: () => void startAgentDemo(),
          },
        ]
      : []),
  ]

  if (status.kind === "offer") {
    if (status.offer === "demo")
      return (
        <Tip
          label="Watch an agent set up this study"
          detail="Plays a scripted session through the same commands an MCP agent sends."
        >
          <Button
            variant="ghost"
            size="sm"
            className="text-dim hover:text-agent-ink"
            onClick={() => void startAgentDemo()}
          >
            <AgentGlyph data-icon="inline-start" /> Watch an agent
          </Button>
        </Tip>
      )
    return (
      <Button
        variant="ghost"
        size="sm"
        className="text-dim hover:text-agent-ink"
        onClick={() => setUi({ connectAgentOpen: true })}
      >
        <AgentGlyph data-icon="inline-start" />
        {status.offer === "turn-on" ? "Agents off" : "Connect an agent"}
      </Button>
    )
  }
  return (
    <ActionMenu
      align="end"
      trigger={
        <Button
          variant="ghost"
          size="sm"
          className={cn(status.working ? "text-agent-ink" : "text-dim")}
        >
          <span className="relative flex" aria-hidden>
            <AgentGlyph data-icon="inline-start" className="text-agent" />
            {status.working ? (
              <span className="absolute -top-0.5 -right-0.5 size-1.5 animate-[agent-pulse_1.2s_ease-in-out_infinite] rounded-full bg-agent" />
            ) : null}
          </span>
          {status.text}
        </Button>
      }
      items={items}
    />
  )
}

/** File and app commands that are not one of the command bar's verbs. */
const FILE_MENU = [
  "geometry.open",
  "geometry.sample",
  "geometry.solidcraft",
  "study.save",
  "report.open",
  "report.export",
  "app.shortcuts",
]

export function TitleBar() {
  const platform = useDesktop((d) => d.bridge?.platform ?? null)
  const fullScreen = useDesktop((d) => d.fullScreen)
  const inset = titleBarInset({ platform, fullScreen })
  const snap = useSession((s) => s.snapshot)
  const theme = useUi((s) => s.theme)
  const setUi = useUi((s) => s.set)
  const ctx = useCommandContext()
  const docName = geometryName(snap)
  const fileItems = FILE_MENU.flatMap((id, i): MenuEntry[] => {
    const c = COMMANDS.find((x) => x.id === id)
    if (!c) return []
    const reason = c.disabledReason?.(ctx) ?? null
    return [
      {
        label: c.label,
        onSelect: () => runCommand(c.id),
        disabled: reason !== null,
        ...(c.shortcut ? { shortcut: c.shortcut } : {}),
        ...(i === 3 || i === 6 ? { separatorBefore: true } : {}),
      },
    ]
  })
  return (
    <header
      data-drag-region
      className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-3 select-none"
    >
      {inset > 0 ? <span aria-hidden className="shrink-0" style={{ width: inset }} /> : null}
      <div className="flex items-center gap-2 pr-1">
        <Logo variant="mark" decorative className="text-foreground" />
        <span className="font-semibold">Loadpath</span>
      </div>
      {docName ? (
        <p className="flex min-w-0 items-center gap-1.5 px-2 text-dim">
          <span aria-hidden className="text-faint">
            /
          </span>
          <span className="truncate font-medium text-foreground">{docName}</span>
          <span aria-hidden className="text-faint">
            /
          </span>
          <span className="truncate">{snap ? studyName(snap) : ""}</span>
        </p>
      ) : null}
      <div className="flex items-center">
        <IconAction
          label="Undo"
          shortcut="mod+z"
          disabled={snap?.canUndo !== true}
          onClick={() => runCommand("edit.undo")}
        >
          <Undo2 />
        </IconAction>
        <IconAction
          label="Redo"
          shortcut="mod+shift+z"
          disabled={snap?.canRedo !== true}
          onClick={() => runCommand("edit.redo")}
        >
          <Redo2 />
        </IconAction>
      </div>
      <div className="flex-1" />
      <div className="flex items-center gap-1">
        <AgentStatus />
        <ConnectionStatus />
        <Button
          variant="ghost"
          size="sm"
          className="text-dim"
          onClick={() => setUi({ paletteOpen: true })}
        >
          <Search data-icon="inline-start" />
          Search
          <Kbd>{shortcutLabel("mod+k")}</Kbd>
        </Button>
        <IconAction
          label={theme === "dark" ? "Light theme" : "Dark theme"}
          onClick={() => setUi({ theme: theme === "dark" ? "light" : "dark" })}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </IconAction>
        <ActionMenu
          align="end"
          trigger={
            <Button variant="ghost" size="icon" aria-label="File" className="text-dim">
              <Ellipsis />
            </Button>
          }
          items={fileItems}
        />
      </div>
      <ConnectAgentDialog />
    </header>
  )
}
