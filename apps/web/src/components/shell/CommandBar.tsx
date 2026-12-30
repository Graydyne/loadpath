import { COMMAND_BAR_HEIGHT, COMPACT_BAR } from "@/lib/panels"
import { cn } from "@/lib/utils"
import { ActionMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  chordOf,
  COMMAND_SPECS,
  commandById,
  isOffered,
  type CommandMenu,
  type CommandSpec,
  type Ctx,
} from "@/lib/commands"
import { editorOf, type Editor } from "@/state/editor"
import { Icon, type IconName } from "../icon"
import { useCommandContext } from "./command-context"
import { commandEntry } from "./command-menu"
import { RunControl } from "./RunControl"
import { ANALYSIS_KIND } from "@loadpath/study"

/*
 * The CommandManager as one floating bar (DESIGN.md): the SolidWorks verbs in study order,
 * Material → Fixtures → External Loads → Mesh → Run → Results. Each menu lists its CommandManager
 * tab from the command registry, so the bar, the palette and the shortcuts never disagree.
 */

const VERB =
  "h-8 rounded-full px-2.5 text-dim hover:text-foreground aria-expanded:text-foreground data-[on=true]:bg-raised data-[on=true]:text-foreground dark:data-[on=true]:bg-selected dark:data-[on=true]:shadow-selected"

/**
 * Verb labels show when the free middle of the canvas (the `@container` the bar sits in, between
 * the tree and the right dock) fits the whole labelled bar; otherwise the verbs are icons, named in
 * their tooltips. The width, not whether a dock is open, decides, so nothing slides under a dock.
 */
const LABEL = "hidden @[56rem]:inline"

function entries(menu: CommandMenu, ctx: Ctx): MenuEntry[] {
  const cmds = COMMAND_SPECS.filter((c) => c.tab === menu && isOffered(c, ctx))
  return cmds.map((c, i): MenuEntry => {
    const prev = cmds[i - 1]
    return {
      ...commandEntry(c, ctx),
      ...(prev && prev.group !== c.group ? { separatorBefore: true } : {}),
    }
  })
}

function MenuVerb({
  label,
  icon,
  menu,
  ctx,
  on,
}: {
  label: string
  icon: IconName
  menu: CommandMenu
  ctx: Ctx
  on: boolean
}) {
  return (
    <ActionMenu
      align="center"
      trigger={
        <Button variant="ghost" className={VERB} data-on={on} aria-label={label}>
          <Icon name={icon} size="md" />
          <span className={LABEL}>{label}</span>
          <Icon name="chevron-down" size="xs" className={cn("opacity-60", COMPACT_BAR.hidden)} />
        </Button>
      }
      items={entries(menu, ctx)}
    />
  )
}

function ActionVerb({ cmd, ctx, on }: { cmd: CommandSpec; ctx: Ctx; on: boolean }) {
  const reason = cmd.disabledReason?.(ctx) ?? null
  return (
    <Tip label={cmd.label} detail={reason ?? cmd.tooltip} shortcut={chordOf(cmd)}>
      <Button
        variant="ghost"
        className={VERB}
        data-on={on}
        aria-label={cmd.label}
        disabled={reason !== null}
        focusableWhenDisabled
        onClick={() => cmd.run(ctx)}
      >
        <Icon name={cmd.icon} size="md" />
        <span className={LABEL}>{cmd.label}</span>
      </Button>
    </Tip>
  )
}

const editing = (e: Editor | null, kinds: readonly Editor["kind"][]) =>
  e !== null && kinds.includes(e.kind)

/** The floating command bar. Its parent places it (Workspace `Overlays`) and is its `@container`. */
export function CommandBar() {
  const ctx = useCommandContext()
  const editor = editorOf(ctx.ui.mode)
  const material = commandById("study.material")
  // The verbs the study's type sets up with: no fixtures or loads in a thermal study, Thermal
  // Loads only where heat is solved (study's ANALYSIS_KIND says which items a type uses).
  const uses = ANALYSIS_KIND[ctx.snap?.analysis.type ?? "static"].items
  return (
    <nav
      aria-label="Commands"
      data-canvas-bar
      className="float corner-smooth flex max-w-full items-center gap-0.5 rounded-full px-1.5"
      // The overlay's first row: the view cube sits below it (lib/panels).
      style={{ height: COMMAND_BAR_HEIGHT }}
    >
      <ActionVerb cmd={material} ctx={ctx} on={editing(editor, ["material"])} />
      {uses.support === "ignored" ? null : (
        <MenuVerb
          label="Fixtures"
          icon="fixed"
          menu="fixtures"
          ctx={ctx}
          on={editing(editor, ["fixture"])}
        />
      )}
      {uses.load === "ignored" ? null : (
        <MenuVerb
          label="External Loads"
          icon="force"
          menu="loads"
          ctx={ctx}
          on={editing(editor, ["load"])}
        />
      )}
      {uses.thermal === "ignored" ? null : (
        <MenuVerb
          label="Thermal Loads"
          icon="thermal-convection"
          menu="thermal"
          ctx={ctx}
          on={editing(editor, ["thermal"])}
        />
      )}
      <MenuVerb
        label="Mesh"
        icon="mesh"
        menu="mesh"
        ctx={ctx}
        on={editing(editor, ["mesh", "refine"])}
      />
      <Separator orientation="vertical" className="mx-1 h-5 self-center" />
      <RunControl />
      <Separator orientation="vertical" className="mx-1 h-5 self-center" />
      <MenuVerb label="Results" icon="stress" menu="results" ctx={ctx} on={false} />
    </nav>
  )
}
