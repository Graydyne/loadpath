import { type LoadpathError, loadpathError } from "@loadpath/contracts"

/*
 * A session's life: live (answers commands), ending (its tab closed or its host is stopping: its
 * job, watchers and writers are being stopped) and ended (nothing of it runs or writes again).
 * Only Session.end moves it on, and never back.
 */

export type Life = "live" | "ending" | "ended"

export const sessionEnded = (): LoadpathError =>
  loadpathError(
    "SessionEnded",
    "This study's tab was closed, so it takes no more commands.",
    "Send the command to an open tab: list them with tab.list, or reopen the closed one with tab.reopen.",
  )
