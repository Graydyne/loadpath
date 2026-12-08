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
  chordOf,
  COMMAND_SPECS,
  isOffered,
  labelOf,
  type CommandSpec,
} from "@/lib/commands"
import { commandContext, useCommandContext } from "@/components/shell/command-context"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { shortcutLabel } from "@/lib/shortcuts"
import { RECENT_GROUP, rankPalette } from "@/lib/palette-search"
import { useState } from "react"
import { cn } from "@/lib/utils"
import { useUi } from "@/state/ui-store"
import { Icon } from "@/components/icon"

/** ⌘K, on shadcn Command. Every entry comes from the command registry. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  const setOpen = useUi((s) => s.setOpen)
  // Subscribed, so disabled reasons update while the palette is open (a run finishing, an agent step).
  const ctx = useCommandContext()
  const [query, setQuery] = useState("")
  const recent = useUi((s) => s.recentCommands)
  const ranCommand = useUi((s) => s.ranCommand)
  const offered = COMMAND_SPECS.filter((c) => isOffered(c, ctx))
  // Ranked here, not by cmdk, so the order is `rankPalette`'s, which test/palette-search checks.
  const groups = rankPalette(query, offered, { recent, canRun: (c) => canRun(c, ctx) })
  // Why the listed commands that can't run can't, each reason once at the top (as menus do),
  // never as grey text on the rows.
  const reasons = open
    ? [...new Set(groups.flatMap((g) => g.commands.flatMap((c) => c.disabledReason?.(ctx) ?? [])))]
    : []
  const run = (c: CommandSpec) => {
    // Closed by running a command, it opens empty next time, as it does after Escape.
    setOpen("palette", false)
    setQuery("")
    const now = commandContext()
    if (!canRun(c, now)) return
    ranCommand(c.id)
    c.run(now)
  }
  return (
    <CommandDialog
      open={open}
      onOpenChange={(o) => {
        setOpen("palette", o)
        if (!o) setQuery("")
      }}
      title="Command palette"
      description="Search for a command to run"
      // Anchored 20% from the top, so the input stays put as results shrink. Opens in 150 ms from
      // scale .98 and 8 px above (opencode); closes at once.
      className="top-[20dvh] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] data-closed:animate-none data-open:slide-in-from-top-2 data-open:zoom-in-98 sm:max-w-[min(calc(100vw-32px),640px)]"
    >
      <Command shouldFilter={false}>
        <CommandInput placeholder="Search commands" value={query} onValueChange={setQuery} />
        <CommandList ref={fadeEdges} className={cn("max-h-[min(420px,50dvh)]", FADE_EDGES)}>
          <CommandEmpty>No command matches.</CommandEmpty>
          {reasons.map((r) => (
            <p key={r} className="px-3 py-1.5 text-xs text-pretty text-dim">
              {r}
            </p>
          ))}
          {open
            ? groups.map(({ group, commands }) => (
                <CommandGroup key={group} heading={group}>
                  {commands.map((c) => {
                    const reason = c.disabledReason?.(ctx) ?? null
                    return (
                      <CommandItem
                        key={c.id}
                        // A recent command is listed twice: under Recent and in its own group.
                        value={group === RECENT_GROUP ? `recent ${c.id}` : c.id}
                        disabled={reason !== null}
                        onSelect={() => run(c)}
                      >
                        <Icon name={c.icon} size="md" />
                        <span>{labelOf(c, ctx)}</span>
                        {c.active?.(ctx) ? (
                          <span className="text-xs text-muted-foreground">on</span>
                        ) : null}
                        {chordOf(c) ? (
                          <CommandShortcut>{shortcutLabel(chordOf(c) ?? "")}</CommandShortcut>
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
