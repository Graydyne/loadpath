import {
  canRun,
  chordOf,
  commandById,
  shortcutOf,
  type CommandId,
  type CommandSpec,
  type Ctx,
} from "../../lib/commands"
import { useCommandContext } from "../shell/command-context"
import { useUi } from "../../state/ui-store"
import { ActionMenu } from "@/components/common/menus"
import { Icon } from "@/components/icon"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"

// Pascal-style view dock: a round floating bar of 32px round buttons, bottom centre.
const PRIMARY: readonly CommandId[] = [
  "view.fit",
  "view.edges",
  "view.mesh",
  "results.deformed",
  "results.animate",
  "results.probe",
  "results.section",
  "results.list",
  "results.turbo",
  "results.banded",
]
const NAVIGATION: readonly CommandId[] = [
  "view.nav.middleRotate",
  "view.nav.middlePan",
  "view.nav.rightRotate",
]
const VIEWS: readonly CommandId[] = [
  "view.front",
  "view.back",
  "view.left",
  "view.right",
  "view.top",
  "view.bottom",
  "view.iso",
]
/** Turning to what is selected and back, after the standard views. */
const LOOKS: readonly CommandId[] = ["view.normal", "view.zoomSelection", "view.previous"]
/** Which model axis is up: a study setting, one of two. */
const UP: readonly CommandId[] = ["view.up.z", "view.up.y"]

function Btn({ cmd, ctx }: { cmd: CommandSpec; ctx: Ctx }) {
  const reason = cmd.disabledReason?.(ctx) ?? null
  const on = cmd.active?.(ctx) ?? false
  return (
    <Tip label={cmd.label} detail={reason ?? undefined} side="top" shortcut={chordOf(cmd)}>
      {cmd.active && reason === null ? (
        <Toggle
          aria-label={cmd.label}
          pressed={on}
          onPressedChange={() => cmd.run(ctx)}
          className="size-8 shrink-0 rounded-full text-dim"
        >
          <Icon name={cmd.icon} size="lg" />
        </Toggle>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          aria-label={cmd.label}
          disabled={reason !== null}
          focusableWhenDisabled
          onClick={() => cmd.run(ctx)}
          className="size-8 rounded-full text-dim aria-disabled:opacity-45"
        >
          <Icon name={cmd.icon} size="lg" />
        </Button>
      )}
    </Tip>
  )
}

/** Sizes in px, as the classes below draw them: a 32px button, the Views button, a divider, a gap. */
const BUTTON = 32
const VIEWS_BUTTON = 76
const DIVIDER = 9
const GAP = 2
const PADDING = 8
/** The bar with every result toggle: two dividers, Fit, Views and the rest of PRIMARY. */
const FULL_WIDTH =
  PADDING + VIEWS_BUTTON + PRIMARY.length * BUTTON + 2 * DIVIDER + (PRIMARY.length + 2) * GAP

export function ViewToolbar() {
  const ctx = useCommandContext()
  const viewsOpen = useUi((s) => s.viewsOpen)
  const setOpen = useUi((s) => s.setOpen)
  const hasResults = !!ctx.snap?.results
  const ids = hasResults ? PRIMARY : PRIMARY.slice(0, 2)
  return (
    // The bar is laid out in the box the full results bar takes, centred, from its left end: the
    // result toggles arrive after the view buttons, so Fit and Views never move when a run ends
    // (layout audit B1: they moved 108px left). On a canvas narrower than the bar it keeps inside
    // the canvas's insets and scrolls sideways.
    <div
      className="pointer-events-none absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 justify-start"
      style={{ width: FULL_WIDTH }}
    >
      <div
        // A labelled group, not role="toolbar": every button stays a Tab stop, which is what a
        // toolbar without arrow-key navigation would promise and break.
        role="group"
        aria-label="View"
        data-canvas-bar
        data-side="bottom"
        className="float corner-smooth panel-enter pointer-events-auto flex h-10 max-w-full min-w-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden rounded-full px-1 [scrollbar-width:none]"
      >
        {ids.slice(0, 1).map((id) => (
          <Btn key={id} cmd={commandById(id)} ctx={ctx} />
        ))}
        <ActionMenu
          side="top"
          align="center"
          open={viewsOpen}
          onOpenChange={(open) => setOpen("views", open)}
          trigger={
            <Button
              variant="ghost"
              aria-label="Standard views"
              className="h-8 rounded-full px-3 text-dim"
              style={{ width: VIEWS_BUTTON }}
            >
              Views <Icon name="chevron-up" size="md" data-icon="inline-end" />
            </Button>
          }
          items={[
            ...VIEWS.map((id) => {
              const c = commandById(id)
              return {
                label: c.label.replace(" view", ""),
                icon: c.icon,
                ...shortcutOf(c),
                onSelect: () => c.run(ctx),
              }
            }),
            ...LOOKS.map((id, i) => {
              const c = commandById(id)
              return {
                label: c.label,
                icon: c.icon,
                ...shortcutOf(c),
                separatorBefore: i === 0,
                disabled: !canRun(c, ctx),
                onSelect: () => c.run(ctx),
              }
            }),
            ...UP.map((id, i) => {
              const c = commandById(id)
              return {
                label: c.label,
                icon: c.icon,
                radio: true,
                checked: c.active?.(ctx) ?? false,
                separatorBefore: i === 0,
                disabled: !canRun(c, ctx),
                onSelect: () => c.run(ctx),
              }
            }),
            // The mouse navigation, one of a set: the menu Space opens is where it is chosen.
            ...NAVIGATION.map((id, i) => {
              const c = commandById(id)
              return {
                label: c.label,
                icon: c.icon,
                radio: true,
                checked: c.active?.(ctx) ?? false,
                separatorBefore: i === 0,
                onSelect: () => c.run(ctx),
              }
            }),
            {
              label: commandById("view.zoomCentre").label,
              icon: commandById("view.zoomCentre").icon,
              checked: commandById("view.zoomCentre").active?.(ctx) ?? false,
              separatorBefore: true,
              onSelect: () => commandById("view.zoomCentre").run(ctx),
            },
          ]}
        />
        <Separator orientation="vertical" className="mx-1 h-5 self-center" />
        {ids.slice(1).map((id, i) => {
          const c = commandById(id)
          return (
            <span key={id} className="contents">
              {hasResults && i === 2 ? (
                <Separator orientation="vertical" className="mx-1 h-5 self-center" />
              ) : null}
              <Btn cmd={c} ctx={ctx} />
            </span>
          )
        })}
      </div>
    </div>
  )
}
