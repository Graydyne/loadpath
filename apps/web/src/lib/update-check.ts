import { type CheckAnswer, type UpdateView, releaseNotesUrl } from "@loadpath/contracts"
import { type UpdateAction, actionLabel, updatePill } from "./update-pill"

/*
 * Check for Updates, where the person asked: Settings' row and the command palette's notice. An
 * update on offer always reads as the title bar's button does, with its first action, so there
 * is one way to install. Pure mappings, tested without rendering.
 */

/** The person's check: not asked, running, or what it found. */
export type CheckStatus =
  | { readonly state: "idle" }
  | { readonly state: "checking" }
  | { readonly state: "answered"; readonly answer: CheckAnswer }

type CheckRowAction =
  | { readonly kind: "check"; readonly label: string; readonly disabled: boolean }
  /** The title bar button's own action (Install, Restart), the one way an update installs. */
  | { readonly kind: "update"; readonly action: UpdateAction; readonly label: string }
  /** A build that does not update itself: the release's page, to download it by hand. */
  | { readonly kind: "download"; readonly label: string; readonly url: string }

export interface CheckRow {
  readonly text: string
  readonly action: CheckRowAction | null
}

const CHECK = "Check for updates"
const DOWNLOAD = "Download from GitHub"

/** Settings' row: the version, and checking for a newer one. */
export const checkRow = (view: UpdateView, status: CheckStatus): CheckRow => {
  const pill = updatePill(view, null)
  if (pill !== null) {
    const [first] = pill.actions
    return {
      text: pill.title,
      action:
        first === undefined || first === "later" || first === "skip"
          ? null
          : { kind: "update", action: first, label: actionLabel(first, pill) },
    }
  }
  const version = `Loadpath ${view.running}`
  if (status.state === "checking" || view.update.state === "checking")
    return { text: version, action: { kind: "check", label: "Checking…", disabled: true } }
  if (status.state === "idle")
    return { text: version, action: { kind: "check", label: CHECK, disabled: false } }
  const { answer } = status
  switch (answer.state) {
    case "latest":
      return { text: `Loadpath ${answer.running} is the latest version.`, action: null }
    case "available":
      // The title bar's button already offers it; nothing on offer any more means it was taken.
      return { text: `Loadpath ${answer.version} is available.`, action: null }
    case "download":
      return {
        text: `Loadpath ${answer.version} is available.`,
        action: { kind: "download", label: DOWNLOAD, url: releaseNotesUrl(answer.version) },
      }
    case "failed":
      return { text: answer.error, action: { kind: "check", label: "Try again", disabled: false } }
    case "off":
      return { text: answer.reason, action: null }
  }
}

/** A notice's single action: the update's own, or the release's page. */
type NoticeAction =
  | { readonly kind: "update"; readonly action: UpdateAction; readonly label: string }
  | { readonly kind: "download"; readonly label: string; readonly url: string }

export interface CheckNotice {
  readonly tone: "info" | "error"
  readonly message: string
  readonly action: NoticeAction | null
}

/** The palette's check, answered in a notice: one line and at most one action. */
export const checkNotice = (answer: CheckAnswer, view: UpdateView | null): CheckNotice => {
  switch (answer.state) {
    case "latest":
      return {
        tone: "info",
        message: `Loadpath ${answer.running} is the latest version.`,
        action: null,
      }
    case "off":
      return { tone: "info", message: answer.reason, action: null }
    case "failed":
      return { tone: "error", message: answer.error, action: null }
    case "download":
      return {
        tone: "info",
        message: `Loadpath ${answer.version} is available.`,
        action: { kind: "download", label: DOWNLOAD, url: releaseNotesUrl(answer.version) },
      }
    case "available": {
      const row = view === null ? null : checkRow(view, { state: "answered", answer })
      return {
        tone: "info",
        message: row?.text ?? `Loadpath ${answer.version} is available.`,
        action: row?.action?.kind === "update" ? row.action : null,
      }
    }
  }
}
