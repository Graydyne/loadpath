import { useEffect } from "react"
import { toast } from "sonner"
import type { SessionClient } from "@/client/session-client"
import { Button } from "@/components/ui/button"
import { useDesktop } from "@/state/desktop-store"
import { getClient, pushToast, useSession } from "@/state/session-store"
import { useTabs } from "@/state/tabs-store"
import { tabsInOrder } from "@loadpath/contracts"
import { blocksUnload, restoreQuestion } from "./unsaved-model"

/*
 * Unsaved changes in the app: the browser asks before a tab with unsaved changes closes, and the
 * first connection to a session offers the unsaved changes an earlier launch left behind.
 * Renders nothing itself; the offer is a toast with its own buttons.
 */

/** Each client is asked once, however often the effect runs (StrictMode, reconnects). */
const offered = new WeakSet<SessionClient>()

/** The restore question: Discard is the quiet choice (outline), Restore the primary one. */
function RestorePrompt(props: {
  readonly question: string
  readonly onRestore: () => void
  readonly onDiscard: () => void
}) {
  return (
    <div
      role="alertdialog"
      aria-label={props.question}
      className="flex w-(--width) items-center gap-3 rounded-lg bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-line"
    >
      <p className="min-w-0 flex-1 text-pretty">{props.question}</p>
      <Button variant="outline" size="sm" onClick={props.onDiscard}>
        Discard
      </Button>
      <Button size="sm" onClick={props.onRestore}>
        Restore
      </Button>
    </div>
  )
}

const offerRestore = async (client: SessionClient) => {
  if (offered.has(client)) return
  offered.add(client)
  const offer = await client.recovery.offer()
  if (offer === null) return
  toast.custom(
    (id) => (
      <RestorePrompt
        question={restoreQuestion(offer.savedAt)}
        onRestore={() => {
          toast.dismiss(id)
          void client.recovery.restore().then((reply) => {
            if (!reply.ok)
              pushToast({ tone: "error", message: reply.error.message, fix: reply.error.fix })
          })
        }}
        onDiscard={() => {
          toast.dismiss(id)
          void client.recovery.discard()
        }}
      />
    ),
    { duration: Number.POSITIVE_INFINITY },
  )
}

export function UnsavedChanges() {
  const desktop = useDesktop((s) => s.bridge !== null)
  const shownBlocks = useSession((s) => blocksUnload(s.snapshot, desktop))
  // Another tab's unsaved changes are lost with the page too.
  const otherBlocks = useTabs(
    (t) => !desktop && t.view !== null && tabsInOrder(t.view).some((tab) => tab.unsaved),
  )
  const blocks = shownBlocks || otherBlocks
  const connected = useSession((s) => s.status.state === "connected" || s.status.state === "mock")

  useEffect(() => {
    if (!blocks) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", ask)
    return () => window.removeEventListener("beforeunload", ask)
  }, [blocks])

  useEffect(() => {
    const client = getClient()
    if (connected && client !== null) void offerRestore(client)
  }, [connected])

  return null
}
