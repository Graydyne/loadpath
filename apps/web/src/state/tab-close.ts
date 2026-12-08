import { type TabId, type TabView, tabsInOrder } from "@loadpath/contracts"
import { create } from "zustand"
import { type CloseQuestion, closeQuestion } from "../lib/study-tabs"
import { LOCAL_AUTHOR, getClient, pushToast } from "./session-store"
import { useTabs } from "./tabs-store"

/*
 * Closing a study tab as a person does: tab.close, and when the session refuses it for unsaved
 * changes or a run going, the tab is shown and the person is asked (VS Code reveals an editor
 * before its save question). The answer sends study.save, or tab.close with discard.
 */

interface Asking {
  readonly tab: TabView
  readonly question: CloseQuestion
}

export const useTabClose = create<{ readonly asking: Asking | null }>(() => ({ asking: null }))

const send = async (
  command: Parameters<NonNullable<ReturnType<typeof getClient>>["execute"]>[0],
) => {
  const client = getClient()
  if (client === null) return null
  // Straight to the client: a Busy here is a question to ask, not a refused run to report.
  return client.execute(command, LOCAL_AUTHOR)
}

const failed = (error: { readonly message: string; readonly fix: string }) =>
  pushToast({ tone: "error", message: error.message, fix: error.fix })

/** Close `id`, asking first when the session says it has unsaved changes or a run going. */
export async function closeTab(id: TabId, discard = false): Promise<void> {
  const reply = await send({ cmd: "tab.close", tab: id, ...(discard ? { discard: true } : {}) })
  if (reply === null || reply.ok) return
  const view = useTabs.getState().view
  const tab = view === null ? undefined : tabsInOrder(view).find((t) => t.id === id)
  const question = tab === undefined ? null : closeQuestion(reply.error.code, tab)
  if (tab === undefined || question === null) return failed(reply.error)
  if (view?.shown.id !== id) await send({ cmd: "tab.switch", tab: id })
  useTabClose.setState({ asking: { tab, question } })
}

/** The person's answer to the close question. */
export async function answerClose(choice: "save" | "discard" | "cancel"): Promise<void> {
  const asking = useTabClose.getState().asking
  useTabClose.setState({ asking: null })
  if (asking === null || choice === "cancel") return
  if (choice === "save") {
    // The question showed this tab, so the app's connection saves this tab's study.
    const saved = await send({ cmd: "study.save" })
    if (saved === null) return
    if (!saved.ok) return failed(saved.error)
    return closeTab(asking.tab.id)
  }
  return closeTab(asking.tab.id, true)
}
