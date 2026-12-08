import { AgentMark } from "@/components/common/AgentMark"
import { useId, type ReactNode } from "react"
import { ActionMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Spinner } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { commandById, isOffered, type CommandId } from "@/lib/commands"
import { AGENT_STATES, agentStatus } from "@/lib/agent-status"
import { shortcutLabel } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"
import { NARROW, titleBarInset } from "@/lib/window-chrome"
import { geometryName, studyName } from "@/lib/study-view"
import { MiddleName } from "@/components/common/MiddleName"
import { historyLabelOf } from "@/lib/history-step"
import { reconnectAgents, useDesktop } from "@/state/desktop-store"
import { exec, getClient, jobOf, useSession } from "@/state/session-store"
import { isAgentJob } from "@/lib/agent-turn"
import { studyJob } from "@/lib/study-jobs"
import { CancelRun } from "./RunControl"
import { useUi } from "@/state/ui-store"
import { Logo } from "@/components/brand/Logo"
import { Icon } from "../icon"
import { runCommand, startAgentDemo, useCommandContext } from "./command-context"
import { commandEntry, sampleMenu } from "./command-menu"
import { ConnectAgentDialog } from "./ConnectAgentDialog"
import { StudyTabs } from "./StudyTabs"
import { useTabs } from "@/state/tabs-store"
import { UpdatePill } from "@/components/update/UpdatePill"

/**
 * An icon button. `action` is its accessible name, the verb a person or an agent looks it up by
 * ("Undo"); `says` is what pressing it does now ("Undo added force 500 N … (Claude)"), shown in
 * the tooltip and read as its description, never folded into the name: a name that carries state
 * text matches searches for the words in it (an agent asking for "Add" pressed Undo).
 */
function IconAction({
  action,
  says,
  shortcut,
  onClick,
  disabled,
  children,
}: {
  action: string
  says?: string
  shortcut?: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  const describedBy = useId()
  const described = says !== undefined && says !== action
  return (
    <>
      <Tip label={says ?? action} shortcut={shortcut}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={action}
          aria-describedby={described ? describedBy : undefined}
          disabled={disabled ?? false}
          onClick={onClick}
          className="text-dim hover:text-foreground"
        >
          {children}
        </Button>
      </Tip>
      {described ? (
        <span id={describedBy} hidden>
          {says}
        </span>
      ) : null}
    </>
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
  // Only a state you can act on is a button; the sample session and connecting are plain words,
  // explained on hover (audit #22: "Sample session" was a button that did nothing, with a pill dot).
  if (!retryable)
    return (
      <Tip label={c.text} detail={c.tip}>
        <span
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- plain text whose tooltip keyboard users reach by focus (WCAG 1.4.13)
          tabIndex={0}
          className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs whitespace-nowrap text-dim"
        >
          {status.state === "connecting" ? <Spinner label={c.text} /> : null}
          {c.text}
        </span>
      </Tip>
    )
  return (
    <Tip label={c.text} detail={c.tip}>
      <Button
        variant="ghost"
        size="sm"
        className="text-dim"
        onClick={() => getClient()?.reconnect()}
      >
        {status.state === "reconnecting" ? (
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
function AgentStatus({ stopOpen = false }: { stopOpen?: boolean }) {
  const snap = useSession((s) => s.snapshot)
  const agentWorking = useSession((s) => s.agentWorking)
  const agentRun = useSession((s) => {
    const job = studyJob(jobOf(s)?.kind)
    return job !== null && isAgentJob(s.run) ? job : null
  })
  const focus = useSession((s) => s.agentFocus)
  const canDemo = useSession((s) => s.capabilities.agentDemo)
  const agentServer = useDesktop((s) => s.agentServer)
  const problem =
    agentServer === null
      ? null
      : agentServer.state === "failed"
        ? {
            label: "Agents can’t connect",
            detail: `${agentServer.error} Quit the app that uses it, then restart Loadpath.`,
          }
        : agentServer.problem === null
          ? null
          : {
              label: "Agent connection problem",
              detail: `${agentServer.problem} Reconnect agents writes the token again.`,
            }
  const setOpen = useUi((s) => s.setOpen)
  const paused = snap?.agents.paused ?? false
  const recent =
    focus?.author.name ??
    snap?.history.findLast((h) => h.author.kind === "agent")?.author.name ??
    null
  const status = agentStatus({
    connected: (snap?.agents.connected ?? []).map((a) => a.name),
    recent,
    paused,
    working: agentWorking,
    offer: canDemo ? "demo" : problem !== null ? "unavailable" : "connect",
  })

  const items: MenuEntry[] = [
    {
      label: paused ? "Resume agents" : "Pause agents",
      icon: paused ? "play" : "pause",
      onSelect: () => void exec({ cmd: "agents.pause", paused: !paused }),
    },
    {
      label: "Connect an agent…",
      icon: "link",
      onSelect: () => setOpen("connectAgent", true),
      separatorBefore: true,
    },
    ...(agentServer !== null
      ? [
          {
            label: "Reconnect agents",
            icon: "rotate-ccw",
            onSelect: () => void reconnectAgents(),
          } satisfies MenuEntry,
        ]
      : []),
    ...(canDemo
      ? [
          {
            label: "Replay agent session",
            icon: "play",
            onSelect: () => void startAgentDemo(),
          } satisfies MenuEntry,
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
            className={cn("text-dim hover:text-foreground", NARROW.iconOnly)}
            onClick={() => void startAgentDemo()}
          >
            <Icon name="play" size="sm" data-icon="inline-start" />
            <span className={NARROW.label}>Watch an agent</span>
          </Button>
        </Tip>
      )
    if (status.offer === "unavailable" && problem !== null)
      return (
        <Tip label={problem.label} detail={problem.detail}>
          <Button
            variant="ghost"
            size="sm"
            className="text-dim hover:text-foreground"
            onClick={() => setOpen("connectAgent", true)}
          >
            <span className="size-1.5 rounded-full bg-fail" aria-hidden />
            {problem.label}
          </Button>
        </Tip>
      )
    return (
      <Button
        variant="ghost"
        size="sm"
        className="text-dim hover:text-foreground"
        onClick={() => setOpen("connectAgent", true)}
      >
        <Icon name="link" size="sm" data-icon="inline-start" />
        Connect an agent
      </Button>
    )
  }
  // The agent's own run can be stopped from here, the way the Run control cancels it. Stop sits
  // before the name, so appearing never moves the agent button the pointer may be on.
  const stoppable =
    agentRun !== null ? (
      <CancelRun kind={agentRun} defaultOpen={stopOpen} stopping={status.who} />
    ) : null
  return (
    <>
      {stoppable}
      <ActionMenu
        align="end"
        trigger={
          <Button
            variant="ghost"
            size="sm"
            className={cn(status.working ? "text-foreground" : "text-dim")}
          >
            <AgentMark working={status.working} className="-ml-1" />
            {status.who}
            {/* Every state word in one grid cell, only the current one shown: the slot is the
              widest word's width, so the button never jitters as the agent starts and stops. */}
            <span className="inline-grid justify-items-start">
              {AGENT_STATES.map((w) => (
                <span
                  key={w}
                  aria-hidden={w !== status.state}
                  className={cn("col-start-1 row-start-1", w !== status.state && "invisible")}
                >
                  {w}
                </span>
              ))}
            </span>
            {problem === null ? null : (
              <span className="size-1.5 rounded-full bg-fail" aria-label={problem.label} />
            )}
          </Button>
        }
        items={items}
      />
    </>
  )
}

/** File and app commands that are not one of the command bar's verbs; "samples" is Open sample ▸. */
const FILE_MENU: readonly (CommandId | "samples")[] = [
  "app.projects",
  "geometry.open",
  "samples",
  "geometry.solidcraft",
  "study.save",
  "study.copy",
  "report.open",
  "report.export",
  "app.shortcuts",
]
/** File menu entries that start a new section. */
const FILE_MENU_BREAKS = new Set<CommandId>(["geometry.open", "study.save", "app.shortcuts"])

/** The logo's box, a button or not: the same size either way, so Undo and Redo never move. */
const LOGO_BOX = "shrink-0 gap-2 border border-transparent px-1.5 font-semibold"

export function TitleBar({ stopOpen = false }: { stopOpen?: boolean } = {}) {
  const platform = useDesktop((d) => d.bridge?.platform ?? null)
  const fullScreen = useDesktop((d) => d.fullScreen)
  const inset = titleBarInset({ platform, fullScreen })
  const snap = useSession((s) => s.snapshot)
  const theme = useUi((s) => s.theme)
  const setTheme = useUi((s) => s.setTheme)
  const setOpen = useUi((s) => s.setOpen)
  const ctx = useCommandContext()
  const docName = geometryName(snap)
  // With study tabs, each tab names its study and the breadcrumb would repeat the shown one.
  const tabbed = useTabs((t) => t.view !== null)
  const fileItems = FILE_MENU.flatMap((id): MenuEntry[] =>
    id === "samples"
      ? [sampleMenu(ctx)]
      : isOffered(commandById(id), ctx)
        ? [
            {
              ...commandEntry(commandById(id), ctx),
              ...(FILE_MENU_BREAKS.has(id) ? { separatorBefore: true } : {}),
            },
          ]
        : [],
  )
  return (
    <header
      data-drag-region
      className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-3 select-none @container/title"
    >
      {inset > 0 ? <span aria-hidden className="shrink-0" style={{ width: inset }} /> : null}
      {isOffered(commandById("app.projects"), ctx) ? (
        // The way back to the projects, as an app's name goes home.
        <Tip label="Projects" shortcut="mod+shift+o">
          <Button variant="ghost" className={LOGO_BOX} onClick={() => runCommand("app.projects")}>
            <Logo variant="mark" decorative className="text-foreground" />
            <span className={NARROW.logoWord}>Loadpath</span>
          </Button>
        </Tip>
      ) : (
        <div className={cn("flex items-center text-sm", LOGO_BOX)}>
          <Logo variant="mark" decorative className="text-foreground" />
          <span className={NARROW.logoWord}>Loadpath</span>
        </div>
      )}
      {/* Undo and Redo sit right after the logo, before the file or the tabs, so opening a part or
          changing tabs never moves them. */}
      <div data-stable-part="history" className="flex shrink-0 items-center">
        <IconAction
          action="Undo"
          says={historyLabelOf("undo", snap)}
          shortcut="mod+z"
          disabled={snap?.canUndo !== true}
          onClick={() => runCommand("edit.undo")}
        >
          <Icon name="undo" size="md" />
        </IconAction>
        <IconAction
          action="Redo"
          says={historyLabelOf("redo", snap)}
          shortcut="mod+shift+z"
          disabled={snap?.canRedo !== true}
          onClick={() => runCommand("edit.redo")}
        >
          <Icon name="redo" size="md" />
        </IconAction>
      </div>
      {!tabbed && docName ? (
        // The breadcrumb starts at the file name: no slash after the logo (audit #22).
        <p className={cn("flex min-w-0 items-center gap-1.5 px-2 text-dim", NARROW.breadcrumb)}>
          {/* A long file name gives way first (its whole name on hover); the study's name keeps
              up to 10rem, so a PLM-style file name never leaves "St…". */}
          <MiddleName name={docName} className="font-medium text-foreground" />
          <span aria-hidden className={cn("shrink-0 text-faint", NARROW.study)}>
            /
          </span>
          <span className={cn("max-w-40 shrink-0 truncate", NARROW.study)}>
            {snap ? studyName(snap) : ""}
          </span>
        </p>
      ) : null}
      {/* The tab strip takes the room the spacer would; its empty end still drags the window. */}
      {tabbed ? <StudyTabs /> : <div className="flex-1" />}
      <div className="flex shrink-0 items-center gap-1">
        {/* First in the cluster, so appearing never moves Search, the theme or the menu. */}
        <UpdatePill />
        <AgentStatus stopOpen={stopOpen} />
        <ConnectionStatus />
        <Button
          variant="ghost"
          size="sm"
          className={cn("text-dim", NARROW.iconOnly)}
          onClick={() => setOpen("palette", true)}
        >
          <Icon name="search" size="sm" data-icon="inline-start" />
          <span className={NARROW.label}>Search</span>
          <Kbd className={NARROW.kbd}>{shortcutLabel("mod+k")}</Kbd>
        </Button>
        <IconAction
          action={theme === "dark" ? "Light theme" : "Dark theme"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} size="md" />
        </IconAction>
        <ActionMenu
          align="end"
          trigger={
            <Button variant="ghost" size="icon" aria-label="File" className="text-dim">
              <Icon name="ellipsis" size="md" />
            </Button>
          }
          items={fileItems}
        />
      </div>
      <ConnectAgentDialog />
    </header>
  )
}
