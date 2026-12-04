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
import { useDesktop } from "@/state/desktop-store"
import { useUi } from "@/state/ui-store"
import { Icon } from "../icon"

/**
 * How to point your own agent at Loadpath. Loadpath ships no agent and asks for no keys: the
 * agent you already use runs `loadpath mcp`, which drives this app when it is listening.
 */
export const AGENT_SETUPS = [
  {
    id: "claude",
    label: "Claude Code",
    logo: "claude-code",
    // A command: run once in a terminal, shown after a "$" prompt.
    file: null,
    snippet: "claude mcp add loadpath -- loadpath mcp",
  },
  {
    id: "codex",
    label: "Codex",
    logo: "codex",
    file: "~/.codex/config.toml",
    snippet: '[mcp_servers.loadpath]\ncommand = "loadpath"\nargs = ["mcp"]',
  },
  {
    id: "cursor",
    label: "Cursor",
    logo: "cursor",
    file: ".cursor/mcp.json",
    snippet: JSON.stringify(
      { mcpServers: { loadpath: { command: "loadpath", args: ["mcp"] } } },
      null,
      2,
    ),
  },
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

/**
 * The snippet as it is used: a terminal command after a "$" prompt on one row, or a config file
 * whose path heads the block like an editor tab. The copy button sits on the row it copies, centred.
 */
function CopyBlock({
  setup,
  copyRef,
}: {
  setup: Setup
  copyRef?: Ref<HTMLButtonElement> | undefined
}) {
  if (setup.file === null)
    return (
      <div className="flex items-center gap-2 rounded-md border bg-field py-1 pr-1 pl-3">
        <pre className="num min-w-0 flex-1 overflow-x-auto py-1.5 text-xs">
          <span aria-hidden className="text-dim select-none">
            ${" "}
          </span>
          {setup.snippet}
        </pre>
        <CopyButton text={setup.snippet} ref={copyRef} />
      </div>
    )
  return (
    <div className="rounded-md border bg-field">
      <div className="flex items-center gap-2 border-b py-1 pr-1 pl-3">
        <span className="num min-w-0 flex-1 truncate text-xs">{setup.file}</span>
        <CopyButton text={setup.snippet} ref={copyRef} />
      </div>
      <pre className="num overflow-x-auto p-3 text-xs leading-relaxed">{setup.snippet}</pre>
    </div>
  )
}

export function ConnectAgentDialog() {
  const open = useUi((s) => s.connectAgentOpen)
  const setOpen = useUi((s) => s.setOpen)
  const access = useDesktop((s) => s.agentAccess)
  const desktop = useDesktop((s) => s.bridge) !== null
  const [tab, setTab] = useState<Setup["id"]>("claude")
  const copy = useRef<HTMLButtonElement>(null)
  const status = !desktop ? (
    <>
      Your agent finds this session through <code className="font-mono">loadpath serve</code> on{" "}
      <span className="tnum">127.0.0.1:{AGENT_PORT}</span>.
    </>
  ) : access?.listening ? (
    <>
      Agents can connect on <span className="tnum">127.0.0.1:{access.port}</span>.
    </>
  ) : (
    <>
      Turn on “Let AI agents connect” in the app menu so agents can reach{" "}
      <span className="tnum">127.0.0.1:{AGENT_PORT}</span>.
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
