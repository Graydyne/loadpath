import { type UpdateView, releaseNotesUrl } from "@loadpath/contracts"

/*
 * The app's own update as the title bar shows it: nothing while it is up to date, checking, or
 * after a quiet failed check; otherwise one small button whose words follow the updater ("Update
 * available", "Downloading 42%", "Restart to update") and whose popover says the rest and offers
 * the actions. One pure mapping from the updater's state, so the button and the popover never
 * disagree and each state is tested without rendering.
 */

/**
 * What the person can press in the popover. The first one offered is the filled button. After a
 * failure, the action that failed is offered again as Retry: Install (download) or Restart.
 */
export type UpdateAction = "install" | "restart" | "skip" | "later"

export interface UpdatePillView {
  /** Names what the button is about: a refused Restart is said only while it is the same. */
  readonly key: string
  readonly version: string
  /** The button's words. */
  readonly label: string
  /** The button's mark: a spinner while it restarts. */
  readonly mark: "update" | "restart" | "failed" | "spinner"
  /** The agent that asked the person to restart, by name; null when none did. */
  readonly askedBy: string | null
  /** The popover's first line, with the version. */
  readonly title: string
  /** One more sentence: why, what happens next, or what went wrong; null when nothing. */
  readonly detail: string | null
  /** Download progress, 0–100, while downloading. */
  readonly percent: number | null
  readonly notes: string
  readonly actions: readonly UpdateAction[]
}

/** The words on each action's button. */
export const actionLabel = (action: UpdateAction, pill: UpdatePillView): string => {
  switch (action) {
    case "install":
      return pill.mark === "failed" ? "Retry" : "Install"
    case "restart":
      return pill.mark === "failed" ? "Retry" : "Restart"
    case "skip":
      return "Skip this version"
    case "later":
      return pill.askedBy === null ? "Later" : "Not now"
  }
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/** The button for `view`, or null when there is nothing to show; `refusal` is why Restart did not go ahead. */
export const updatePill = (
  view: UpdateView | null,
  refusal: string | null,
): UpdatePillView | null => {
  if (view === null) return null
  const { running, update } = view
  switch (update.state) {
    case "off":
    case "idle":
    case "checking":
      return null
    case "available":
      return {
        key: `available ${update.version}`,
        version: update.version,
        label: "Update available",
        mark: "update",
        askedBy: null,
        title: `Loadpath ${update.version} is available.`,
        detail: `You have ${running}.`,
        percent: null,
        notes: releaseNotesUrl(update.version),
        actions: ["install", "skip", "later"],
      }
    case "downloading":
      return {
        key: `downloading ${update.version}`,
        version: update.version,
        label: `Downloading ${update.percent}%`,
        mark: "update",
        askedBy: null,
        title: `Downloading Loadpath ${update.version}.`,
        detail: null,
        percent: update.percent,
        notes: releaseNotesUrl(update.version),
        actions: [],
      }
    case "ready": {
      const askedBy = update.asked?.by ?? null
      return {
        key: `ready ${update.version} ${update.asked?.at ?? ""}`,
        version: update.version,
        label: "Restart to update",
        mark: "restart",
        askedBy,
        title: `Loadpath ${update.version} is ready to install.`,
        detail:
          refusal ??
          (askedBy === null
            ? "Restart now, or it installs when you quit."
            : `${askedBy} asks you to restart now. It also installs when you quit.`),
        percent: null,
        notes: releaseNotesUrl(update.version),
        actions: ["restart", "later"],
      }
    }
    case "restarting":
      return {
        key: `restarting ${update.version}`,
        version: update.version,
        label: "Restarting…",
        mark: "spinner",
        askedBy: null,
        title: `Restarting to install Loadpath ${update.version}.`,
        detail: null,
        percent: null,
        notes: releaseNotesUrl(update.version),
        actions: [],
      }
    case "failed":
      // A failed check is quiet (it tries again by itself); a failed download or install is the
      // person's to retry.
      if (update.stage === "check") return null
      return {
        key: `failed ${update.stage} ${update.version} ${update.retryAt}`,
        version: update.version,
        label: "Update failed",
        mark: "failed",
        askedBy: null,
        title:
          update.stage === "download"
            ? `Loadpath ${update.version} did not download.`
            : `Loadpath ${update.version} did not install.`,
        detail: sentence(update.error),
        percent: null,
        notes: releaseNotesUrl(update.version),
        // Retry downloads again, or restarts again; a version already downloaded is not skipped.
        actions: update.stage === "download" ? ["install", "skip", "later"] : ["restart", "later"],
      }
  }
}
