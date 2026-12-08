import { AgentMark } from "@/components/common/AgentMark"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { type UpdateAction, type UpdatePillView, actionLabel, updatePill } from "@/lib/update-pill"
import { cn } from "@/lib/utils"
import { NARROW } from "@/lib/window-chrome"
import {
  dismissUpdate,
  installUpdate,
  restartToUpdate,
  skipUpdate,
  useDesktop,
} from "@/state/desktop-store"

/*
 * The app's own update, in the title bar: nothing while Loadpath is up to date; otherwise one quiet
 * button that follows the updater ("Update available", "Downloading 42%", "Restart to update")
 * and opens a popover with the version, its release notes and the actions. It is the one place to
 * act on an update. It never restarts by itself; a downloaded update also installs at the next quit.
 */

const MARK = {
  update: <Icon name="circle-arrow-down" size="sm" data-icon="inline-start" />,
  restart: <Icon name="rotate-ccw" size="sm" data-icon="inline-start" />,
  failed: <Icon name="circle-alert" size="sm" data-icon="inline-start" className="text-fail" />,
  // The button's own words name it; the spinner stays out of its accessible name.
  spinner: (
    <span aria-hidden className="inline-flex">
      <Spinner label="Restarting" />
    </span>
  ),
} as const

/** The button and its popover for one state; `act` runs the action pressed. */
export function UpdatePillButton({
  pill,
  act,
  defaultOpen = false,
}: {
  readonly pill: UpdatePillView
  readonly act: (action: UpdateAction) => void
  readonly defaultOpen?: boolean
}) {
  const [primary, ...rest] = pill.actions
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={cn("rounded-full", NARROW.iconOnly)}
            data-stable-slot="update"
          />
        }
      >
        {pill.askedBy === null ? MARK[pill.mark] : <AgentMark className="-ml-1" />}
        <span className={NARROW.label}>
          {pill.percent === null ? (
            pill.label
          ) : (
            // Every percent the same width, so the bar beside it never moves as it counts.
            <>
              Downloading{" "}
              <span className="tnum inline-block w-[4ch] text-left">{pill.percent}%</span>
            </>
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-72 gap-3">
        <PopoverHeader>
          <PopoverTitle className="text-pretty">{pill.title}</PopoverTitle>
          {/* The release notes end the sentence, so the actions keep a row of their own. */}
          <p className="text-pretty">
            {pill.detail === null ? null : <>{pill.detail} </>}
            <a
              href={pill.notes}
              target="_blank"
              rel="noreferrer"
              className="whitespace-nowrap text-brand underline-offset-4 hover:underline"
            >
              Release notes
            </a>
          </p>
        </PopoverHeader>
        {pill.percent === null ? null : (
          <Progress value={pill.percent} aria-label={`Downloading, ${pill.percent}%`} />
        )}
        {primary === undefined ? null : (
          <div className="flex items-center justify-end gap-2">
            {rest.toReversed().map((action) => (
              <Button key={action} variant="ghost" size="sm" onClick={() => act(action)}>
                {actionLabel(action, pill)}
              </Button>
            ))}
            <Button size="sm" onClick={() => act(primary)}>
              {actionLabel(primary, pill)}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The update as the desktop store holds it; renders nothing outside the app or when up to date. */
export function UpdatePill() {
  // Only stored values come out of the store: a selector that built the pill would hand React a
  // new object on every read, which it takes for a change and renders forever.
  const update = useDesktop((s) => s.update)
  const refused = useDesktop((s) => s.restartRefused)
  const dismissed = useDesktop((s) => s.updateDismissed)
  const plain = updatePill(update, null)
  const pill =
    plain !== null && refused !== null && refused.key === plain.key
      ? updatePill(update, refused.reason)
      : plain
  if (pill === null || pill.key === dismissed) return null
  const act = (action: UpdateAction) => {
    switch (action) {
      case "install":
      case "retry":
        return installUpdate()
      case "restart":
        return void restartToUpdate(pill.key)
      case "skip":
        return skipUpdate()
      case "later":
        return dismissUpdate(pill.key)
    }
  }
  return <UpdatePillButton pill={pill} act={act} />
}
