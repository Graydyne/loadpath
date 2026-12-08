import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { type UpdateLineView, updateLine } from "@/lib/update-line"
import { dismissUpdate, restartToUpdate, useDesktop } from "@/state/desktop-store"

/*
 * The app's own update, said in one line at the corner where the restore question also appears:
 * "Update ready: Loadpath 0.2.0. Restart to update." with Later and Restart. It never restarts by
 * itself; Later puts it off until there is something new to say, and the update installs at the
 * next quit anyway. Checking, downloading and failures stay quiet.
 */

/** One line: what to say, and Later and Restart when there is a choice. */
export function UpdateLine(props: {
  readonly line: UpdateLineView
  readonly onRestart: () => void
  readonly onLater: () => void
}) {
  const { line } = props
  return (
    <div
      role="status"
      className="flex w-(--width) items-center gap-3 rounded-lg bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-line"
    >
      <p className="min-w-0 flex-1 text-pretty">{line.text}</p>
      {line.offer === null ? null : (
        <>
          <Button variant="outline" size="sm" onClick={props.onLater}>
            {line.offer.later}
          </Button>
          <Button size="sm" onClick={props.onRestart}>
            Restart
          </Button>
        </>
      )}
    </div>
  )
}

const TOAST_ID = "loadpath-update"

/** Shows the line while there is one the person has not put off; renders nothing itself. */
export function UpdateNotice() {
  // Only stored values come out of the store: a selector that builds the line would hand React a
  // new object on every read, which it takes for a change and renders forever.
  const update = useDesktop((s) => s.update)
  const refused = useDesktop((s) => s.restartRefused)
  const dismissed = useDesktop((s) => s.updateDismissed)
  const plain = updateLine(update, null)
  const said =
    plain !== null && refused !== null && refused.key === plain.key
      ? updateLine(update, refused.reason)
      : plain
  const line = said !== null && said.key === dismissed ? null : said
  const key = line?.key ?? null
  const text = line?.text ?? null
  const later = line?.offer?.later ?? null
  const shown = useRef(false)

  useEffect(() => {
    if (key === null || text === null) {
      // Only a line on screen is dismissed. Sonner delivers a dismissal a frame or two late, and a
      // late one removed the line that appeared meanwhile (an update ready just after launch).
      if (shown.current) toast.dismiss(TOAST_ID)
      shown.current = false
      return
    }
    shown.current = true
    const view: UpdateLineView = { key, text, offer: later === null ? null : { later } }
    toast.custom(
      () => (
        <UpdateLine
          line={view}
          onRestart={() => void restartToUpdate(key)}
          onLater={() => dismissUpdate(key)}
        />
      ),
      { id: TOAST_ID, duration: Number.POSITIVE_INFINITY },
    )
  }, [key, text, later])

  return null
}
