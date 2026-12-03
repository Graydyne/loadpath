import { ChevronDown } from "lucide-react"
import { ActionMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  COMMANDS,
  useCommandContext,
  type CommandMenu,
  type CommandSpec,
  type Ctx,
} from "@/lib/commands"
import type { Editor } from "@/state/ui-store"
import { cn } from "@/lib/utils"
import { FixedIcon, ForceIcon, MeshIcon, VonMisesIcon, type Icon } from "../icons"
import { RunControl } from "./RunControl"

/*
 * The CommandManager as one floating bar (DESIGN.md): the SolidWorks verbs in study order,
 * Material → Fixtures → External Loads → Mesh → Run → Results. Each menu lists its CommandManager
 * tab from the command registry, so the bar, the palette and the shortcuts never disagree.
 */

const VERB =
  "h-8 rounded-full px-2.5 text-dim hover:text-foreground aria-expanded:text-foreground data-[on=true]:bg-raised data-[on=true]:text-foreground dark:data-[on=true]:bg-selected dark:data-[on=true]:shadow-selected"

function entries(menu: CommandMenu, ctx: Ctx): MenuEntry[] {
  const cmds = COMMANDS.filter((c) => c.tab === menu)
  return cmds.map((c, i): MenuEntry => {
    const reason = c.disabledReason?.(ctx) ?? null
    const IconC = c.icon
    const prev = cmds[i - 1]
    return {
      label: c.label,
      icon: <IconC size={16} />,
      onSelect: () => c.run(ctx),
      disabled: reason !== null,
      ...(reason ? { hint: reason } : {}),
      ...(c.shortcut ? { shortcut: c.shortcut } : {}),
      ...(c.active ? { checked: c.active(ctx) } : {}),
      ...(prev && prev.group !== c.group ? { separatorBefore: true } : {}),
    }
  })
}

function MenuVerb({
  label,
  icon: IconC,
  menu,
  ctx,
  on,
}: {
  label: string
  icon: Icon
  menu: CommandMenu
  ctx: Ctx
  on: boolean
}) {
  return (
    <ActionMenu
      align="center"
      trigger={
        <Button variant="ghost" className={VERB} data-on={on} aria-label={label}>
          <IconC size={16} className="size-4" />
          <span className="hidden group-data-[compact=false]/bar:xl:inline">{label}</span>
          <ChevronDown className="size-3 opacity-60" />
        </Button>
      }
      items={entries(menu, ctx)}
    />
  )
}

function ActionVerb({ cmd, ctx, on }: { cmd: CommandSpec; ctx: Ctx; on: boolean }) {
  const reason = cmd.disabledReason?.(ctx) ?? null
  const IconC = cmd.icon
  return (
    <Tip label={cmd.label} detail={reason ?? cmd.tooltip} shortcut={cmd.shortcut}>
      <Button
        variant="ghost"
        className={VERB}
        data-on={on}
        aria-label={cmd.label}
        disabled={reason !== null}
        focusableWhenDisabled
        onClick={() => cmd.run(ctx)}
      >
        <IconC size={16} className="size-4" />
        <span className="hidden group-data-[compact=false]/bar:xl:inline">{cmd.label}</span>
      </Button>
    </Tip>
  )
}

const editing = (e: Editor | null, kinds: readonly Editor["kind"][]) =>
  e !== null && kinds.includes(e.kind)

/**
 * `compact` while a right dock is open: verbs drop to icons (named in their tooltips) and the bar
 * centres in the canvas left between the tree and the dock, so it never runs under either.
 */
export function CommandBar({ compact }: { compact: boolean }) {
  const ctx = useCommandContext()
  const editor = ctx.ui.editor
  const material = COMMANDS.find((c) => c.id === "study.material")
  return (
    <nav
      aria-label="Commands"
      data-compact={compact}
      className={cn(
        "group/bar float corner-smooth absolute top-3 z-20 flex h-11 -translate-x-1/2 items-center gap-0.5 rounded-full px-1.5",
        compact ? "left-[calc((100%_+_264px_-_348px)/2)]" : "left-1/2",
      )}
    >
      {material ? <ActionVerb cmd={material} ctx={ctx} on={editing(editor, ["material"])} /> : null}
      <MenuVerb
        label="Fixtures"
        icon={FixedIcon}
        menu="fixtures"
        ctx={ctx}
        on={editing(editor, ["fixture"])}
      />
      <MenuVerb
        label="External Loads"
        icon={ForceIcon}
        menu="loads"
        ctx={ctx}
        on={editing(editor, ["load"])}
      />
      <MenuVerb
        label="Mesh"
        icon={MeshIcon}
        menu="mesh"
        ctx={ctx}
        on={editing(editor, ["mesh", "refine"])}
      />
      <Separator orientation="vertical" className="mx-1 h-5 self-center" />
      <RunControl />
      <Separator orientation="vertical" className="mx-1 h-5 self-center" />
      <MenuVerb label="Results" icon={VonMisesIcon} menu="results" ctx={ctx} on={false} />
    </nav>
  )
}
