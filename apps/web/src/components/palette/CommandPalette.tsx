import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import {
  canRun,
  COMMANDS,
  commandContext,
  useCommandContext,
  type CommandSpec,
} from "@/lib/commands"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { shortcutLabel } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"
import { useUi } from "@/state/ui-store"

const TAB_LABEL: Record<string, string> = {
  study: "Study",
  fixtures: "Fixtures",
  loads: "External Loads",
  mesh: "Mesh",
  run: "Run",
  results: "Results",
  report: "Report",
}

function groupOf(c: CommandSpec) {
  return c.tab ? (TAB_LABEL[c.tab] ?? c.group) : c.group
}

/** ⌘K, on shadcn Command. Every entry comes from the command registry. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  const setUi = useUi((s) => s.set)
  // Subscribed, so disabled reasons update while the palette is open (a run finishing, an agent step).
  const ctx = useCommandContext()
  const groups = [...new Set(COMMANDS.map(groupOf))]
  const run = (c: CommandSpec) => {
    setUi({ paletteOpen: false })
    const now = commandContext()
    if (canRun(c, now)) c.run(now)
  }
  return (
    <CommandDialog
      open={open}
      onOpenChange={(o) => setUi({ paletteOpen: o })}
      title="Command palette"
      description="Search for a command to run"
      // Opens in 150 ms from scale .98 and 8 px above (opencode); closes at once.
      className="duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] data-closed:animate-none data-open:slide-in-from-top-2 data-open:zoom-in-98 sm:max-w-[min(calc(100vw-32px),640px)]"
    >
      <Command>
        <CommandInput placeholder="Search commands" />
        <CommandList ref={fadeEdges} className={cn("max-h-[min(420px,50dvh)]", FADE_EDGES)}>
          <CommandEmpty>No command matches.</CommandEmpty>
          {open
            ? groups.map((g) => (
                <CommandGroup key={g} heading={g}>
                  {COMMANDS.filter((c) => groupOf(c) === g).map((c) => {
                    const reason = c.disabledReason?.(ctx) ?? null
                    const IconC = c.icon
                    return (
                      <CommandItem
                        key={c.id}
                        value={`${c.label} ${c.id}`}
                        keywords={[c.keywords ?? "", c.group]}
                        disabled={reason !== null}
                        onSelect={() => run(c)}
                      >
                        <IconC size={16} />
                        <span>{c.label}</span>
                        {c.active?.(ctx) ? (
                          <span className="text-xs text-muted-foreground">on</span>
                        ) : null}
                        {reason ? (
                          <span className="truncate text-xs text-muted-foreground">{reason}</span>
                        ) : null}
                        {c.shortcut ? (
                          <CommandShortcut>{shortcutLabel(c.shortcut)}</CommandShortcut>
                        ) : null}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              ))
            : null}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
