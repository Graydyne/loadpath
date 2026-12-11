import { Button } from "@/components/ui/button"
import { checkRow } from "@/lib/update-check"
import { actOnUpdate, checkForUpdates, useDesktop } from "@/state/desktop-store"

/** A link-styled button that sits in the sentence. */
const LINK = "h-auto p-0 align-baseline text-sm"

/*
 * Settings' version row: "Loadpath 0.1.10 · Check for updates", then what the check found, in the
 * same line. An update on offer reads as the title bar's button does and offers its action, so it
 * installs the one way. Outside the desktop app there is nothing to check, and no row.
 */
export function UpdateCheckRow() {
  const update = useDesktop((s) => s.update)
  const status = useDesktop((s) => s.updateCheck)
  if (update === null) return null
  const row = checkRow(update, status)
  const action = row.action
  // A sentence ends with its own stop; the bare version takes a dot before the action.
  const joiner = /[.!?]$/.test(row.text) ? " " : " · "
  return (
    <p className="text-pretty" aria-live="polite">
      {row.text}
      {action === null ? null : (
        <>
          {joiner}
          {action.kind === "download" ? (
            <a
              href={action.url}
              target="_blank"
              rel="noreferrer"
              className="whitespace-nowrap text-brand underline-offset-4 hover:underline"
            >
              {action.label}
            </a>
          ) : (
            <Button
              size="sm"
              variant="link"
              className={LINK}
              disabled={action.kind === "check" && action.disabled}
              onClick={() =>
                action.kind === "check" ? void checkForUpdates() : actOnUpdate(action.action)
              }
            >
              {action.label}
            </Button>
          )}
        </>
      )}
    </p>
  )
}
