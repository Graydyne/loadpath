import { Check, Copy } from "lucide-react"
import { useState } from "react"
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

/**
 * How to point your own agent at Loadpath. Loadpath ships no agent and asks for no keys: the
 * agent you already use runs `loadpath mcp`, which drives this app when it is listening.
 */
export const AGENT_SETUPS = [
  {
    id: "claude",
    label: "Claude Code",
    where: "Run once in a terminal:",
    snippet: "claude mcp add loadpath -- loadpath mcp",
  },
  {
    id: "codex",
    label: "Codex",
    where: "Add to ~/.codex/config.toml:",
    snippet: '[mcp_servers.loadpath]\ncommand = "loadpath"\nargs = ["mcp"]',
  },
  {
    id: "cursor",
    label: "Cursor",
    where: "Add to .cursor/mcp.json in your project:",
    snippet: JSON.stringify(
      { mcpServers: { loadpath: { command: "loadpath", args: ["mcp"] } } },
      null,
      2,
    ),
  },
] as const

function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="relative rounded-md border bg-field">
      <pre className="num overflow-x-auto p-3 pr-11 text-xs leading-relaxed">{text}</pre>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={copied ? "Copied" : "Copy"}
        className="absolute top-1.5 right-1.5"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}

export function ConnectAgentDialog() {
  const open = useUi((s) => s.connectAgentOpen)
  const setUi = useUi((s) => s.set)
  const access = useDesktop((s) => s.agentAccess)
  const desktop = useDesktop((s) => s.bridge) !== null
  const status = !desktop ? (
    <>
      The agent finds this session through <code className="font-mono">loadpath serve</code> on{" "}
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
    <Dialog open={open} onOpenChange={(o) => setUi({ connectAgentOpen: o })}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Connect your agent</DialogTitle>
          <DialogDescription>
            Use the agent you already have. It drives this study through{" "}
            <code className="font-mono">loadpath mcp</code>, and every change it makes shows up
            here, with its name, and can be undone. {status}
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="claude" className="gap-3">
          <TabsList>
            {AGENT_SETUPS.map((a) => (
              <TabsTrigger key={a.id} value={a.id}>
                {a.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {AGENT_SETUPS.map((a) => (
            <TabsContent key={a.id} value={a.id} className="flex flex-col gap-2">
              <p className="text-xs text-muted-foreground">{a.where}</p>
              <CopyBlock text={a.snippet} />
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
