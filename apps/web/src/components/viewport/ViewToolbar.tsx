import { ChevronUp } from "lucide-react"
import { COMMANDS, useCommandContext, type CommandSpec, type Ctx } from "../../lib/commands"
import { ActionMenu } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"

// Pascal-style view dock: a round floating bar of 32px round buttons, bottom centre.
const PRIMARY = [
  "view.fit",
  "view.edges",
  "view.mesh",
  "results.deformed",
  "results.animate",
  "results.probe",
  "results.turbo",
  "results.banded",
]
const VIEWS = [
  "view.front",
  "view.back",
  "view.left",
  "view.right",
  "view.top",
  "view.bottom",
  "view.iso",
]

const byId = (id: string) => COMMANDS.find((c) => c.id === id)

function Btn({ cmd, ctx }: { cmd: CommandSpec; ctx: Ctx }) {
  const reason = cmd.disabledReason?.(ctx) ?? null
  const on = cmd.active?.(ctx) ?? false
  const IconC = cmd.icon
  return (
    <Tip label={cmd.label} detail={reason ?? undefined} side="top" shortcut={cmd.shortcut}>
      {cmd.active && reason === null ? (
        <Toggle
          aria-label={cmd.label}
          pressed={on}
          onPressedChange={() => cmd.run(ctx)}
          className="size-8 rounded-full text-dim"
        >
          <IconC size={18} className="size-[18px]" />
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
          <IconC size={18} className="size-[18px]" />
        </Button>
      )}
    </Tip>
  )
}

export function ViewToolbar() {
  const ctx = useCommandContext()
  const hasResults = !!ctx.snap?.results
  const ids = hasResults ? PRIMARY : PRIMARY.slice(0, 2)
  return (
    <div
      // A labelled group, not role="toolbar": every button stays a Tab stop, which is what a toolbar
      // without arrow-key navigation would promise and break.
      role="group"
      aria-label="View"
      data-side="bottom"
      className="float corner-smooth panel-enter pointer-events-auto absolute bottom-3 left-1/2 z-10 flex h-10 -translate-x-1/2 items-center gap-0.5 rounded-full px-1"
    >
      {ids.slice(0, 1).map((id) => {
        const c = byId(id)
        return c ? <Btn key={id} cmd={c} ctx={ctx} /> : null
      })}
      <ActionMenu
        side="top"
        align="center"
        trigger={
          <Button
            variant="ghost"
            aria-label="Standard views"
            className="h-8 rounded-full px-3 text-dim"
          >
            Views <ChevronUp data-icon="inline-end" />
          </Button>
        }
        items={VIEWS.flatMap((id) => {
          const c = byId(id)
          return c
            ? [
                {
                  label: c.label.replace(" view", ""),
                  ...(c.shortcut ? { shortcut: c.shortcut } : {}),
                  onSelect: () => c.run(ctx),
                },
              ]
            : []
        })}
      />
      <Separator orientation="vertical" className="mx-1 h-5 self-center" />
      {ids.slice(1).map((id, i) => {
        const c = byId(id)
        return (
          <span key={id} className="contents">
            {hasResults && i === 2 ? (
              <Separator orientation="vertical" className="mx-1 h-5 self-center" />
            ) : null}
            {c ? <Btn cmd={c} ctx={ctx} /> : null}
          </span>
        )
      })}
    </div>
  )
}
