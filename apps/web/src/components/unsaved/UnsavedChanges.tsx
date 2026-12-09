import { useEffect, useState } from "react"
import type { SessionClient } from "@/client/session-client"
import { RestoreDialog } from "./RestoreDialog"
import { useDesktop } from "@/state/desktop-store"
import { getClient, pushToast, useSession } from "@/state/session-store"
import { useTabs } from "@/state/tabs-store"
import { tabsInOrder } from "@loadpath/contracts"
import { blocksUnload, restoreQuestion } from "./unsaved-model"

/*
 * Unsaved changes in the app: the browser asks before a tab with unsaved changes closes, and the
 * first connection to a session offers the unsaved changes an earlier launch left behind.
 * The offer is a dialog (RestoreDialog): two choices are never a toast.
 */

/** Each client is asked once, however often the effect runs (StrictMode, reconnects). */
const offered = new WeakSet<SessionClient>()

export function UnsavedChanges() {
  const desktop = useDesktop((s) => s.bridge !== null)
  const shownBlocks = useSession((s) => blocksUnload(s.snapshot, desktop))
  // Another tab's unsaved changes are lost with the page too.
  const otherBlocks = useTabs(
    (t) => !desktop && t.view !== null && tabsInOrder(t.view).some((tab) => tab.unsaved),
  )
  const blocks = shownBlocks || otherBlocks
  const connected = useSession((s) => s.status.state === "connected" || s.status.state === "mock")
  const [offer, setOffer] = useState<{ client: SessionClient; savedAt: string } | null>(null)

  useEffect(() => {
    if (!blocks) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", ask)
    return () => window.removeEventListener("beforeunload", ask)
  }, [blocks])

  useEffect(() => {
    const client = getClient()
    if (!connected || client === null || offered.has(client)) return
    offered.add(client)
    void client.recovery.offer().then((found) => {
      if (found !== null) setOffer({ client, savedAt: found.savedAt })
    })
  }, [connected])

  return (
    <RestoreDialog
      question={offer === null ? null : restoreQuestion(offer.savedAt)}
      onRestore={() => {
        if (offer === null) return
        setOffer(null)
        void offer.client.recovery.restore().then((reply) => {
          if (!reply.ok)
            pushToast({ tone: "error", message: reply.error.message, fix: reply.error.fix })
        })
      }}
      onDiscard={() => {
        if (offer === null) return
        setOffer(null)
        void offer.client.recovery.discard()
      }}
    />
  )
}
