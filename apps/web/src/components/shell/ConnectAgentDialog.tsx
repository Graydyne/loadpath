import { useRef, useState, type Ref } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AGENT_PORT } from "@/client/desktop-bridge"
import { reconnectAgents, useDesktop } from "@/state/desktop-store"
import { useUi } from "@/state/ui-store"
import { Icon } from "../icon"

/**
 * How to point your own agent at Loadpath. Loadpath ships no agent and asks for no keys: the
 * agent you already use runs `loadpath mcp`, which drives this app; `loadpath mcp setup` registers
 * it with that agent once.
 */
export const AGENT_SETUPS = [
  { id: "claude", label: "Claude Code", logo: "claude-code", command: "loadpath mcp setup claude" },
  { id: "codex", label: "Codex", logo: "codex", command: "loadpath mcp setup codex" },
  { id: "cursor", label: "Cursor", logo: "cursor", command: "loadpath mcp setup cursor" },
] as const

type Setup = (typeof AGENT_SETUPS)[number]

function CopyButton({ text, ref }: { text: string; ref?: Ref<HTMLButtonElement> | undefined }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon-sm"
      aria-label={copied ? "Copied" : "Copy"}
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

/** The command after a "$" prompt, with its copy button on the same row. */
function CopyBlock({
  setup,
  copyRef,
}: {
  setup: Setup
  copyRef?: Ref<HTMLButtonElement> | undefined
}) {
  return (
    <div className="flex items-center gap-2 rounded-md border bg-field py-1 pr-1 pl-3">
      <pre className="num min-w-0 flex-1 overflow-x-auto py-1.5 text-xs">
        <span aria-hidden className="text-dim select-none">
          ${" "}
        </span>
        {setup.command}
      </pre>
      <CopyButton text={setup.command} ref={copyRef} />
    </div>
  )
}

export function ConnectAgentDialog() {
  const open = useUi((s) => s.connectAgentOpen)
  const setOpen = useUi((s) => s.setOpen)
  const [tab, setTab] = useState<Setup["id"]>("claude")
  const copy = useRef<HTMLButtonElement>(null)
  const server = useDesktop((s) => s.agentServer)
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
        Opened from the keyboard, focus lands on Copy, the one thing to do here. Opened by pointer
        or by the app, it lands on the dialog itself, so no ring shows until a key is pressed.
      */}
      <DialogContent
        className="sm:max-w-[520px]"
        initialFocus={(how) =>
          how === "keyboard"
            ? copy.current
            : (copy.current?.closest<HTMLElement>("[data-slot=dialog-content]") ?? true)
        }
      >
        <DialogHeader>
          <DialogTitle>Connect your agent</DialogTitle>
          <DialogDescription className="text-foreground">
            Every change your agent makes shows up here with its name, and can be undone.
          </DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as Setup["id"])} className="gap-3">
          <TabsList>
            {AGENT_SETUPS.map((a) => (
              <TabsTrigger key={a.id} value={a.id}>
                <Icon name={a.logo} size="sm" />
                {a.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {AGENT_SETUPS.map((a) => (
            <TabsContent key={a.id} value={a.id}>
              <CopyBlock setup={a} {...(a.id === tab ? { copyRef: copy } : {})} />
            </TabsContent>
          ))}
        </Tabs>
        <p className="text-sm">{status}</p>
      </DialogContent>
    </Dialog>
  )
}
