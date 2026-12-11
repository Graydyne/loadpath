import type { CheckAnswer, UpdateView } from "@loadpath/contracts"

/*
 * What Check for Updates says when the app menu started it: a small native alert, as Mac apps
 * answer that menu item. It works with no window open (the menu stays while Loadpath runs), and
 * main already asks its own questions this way (Projects Folder, Install Command Line Tool).
 * At most one action, always the first button; the other only closes the alert. The action is
 * the title bar button's own (Install, Restart) or, where Loadpath does not update itself, the
 * release's page on GitHub.
 */

type CheckAction = "install" | "restart" | "github"

export interface CheckDialog {
  readonly type: "info" | "warning"
  readonly message: string
  readonly detail?: string
  /** The action's button first when there is one, then the one that closes the alert. */
  readonly buttons: readonly string[]
  readonly action: CheckAction | null
}

const told = (message: string, detail?: string): CheckDialog => ({
  type: "info",
  message,
  ...(detail === undefined ? {} : { detail }),
  buttons: ["OK"],
  action: null,
})

const offer = (
  message: string,
  detail: string,
  label: string,
  action: CheckAction,
): CheckDialog => ({ type: "info", message, detail, buttons: [label, "Later"], action })

/** The alert for `answer`, given where the update stands now; null when there is nothing to say. */
export const checkDialog = (answer: CheckAnswer, view: UpdateView): CheckDialog | null => {
  switch (answer.state) {
    case "latest":
      return told(`Loadpath ${answer.running} is the latest version.`)
    case "off":
      return told(answer.reason)
    case "failed":
      return { ...told(answer.error), type: "warning" }
    case "download":
      return offer(
        `Loadpath ${answer.version} is available.`,
        `You have ${view.running}. This copy doesn't update itself: download the new version from GitHub and install it.`,
        "Download from GitHub",
        "github",
      )
    case "available": {
      const update = view.update
      switch (update.state) {
        case "available":
          return offer(
            `Loadpath ${update.version} is available.`,
            `You have ${view.running}.`,
            "Install",
            "install",
          )
        case "downloading":
          return told(
            `Downloading Loadpath ${update.version}.`,
            "The button in the title bar shows how far along it is.",
          )
        case "ready":
          return offer(
            `Loadpath ${update.version} is ready to install.`,
            "Restart now, or it installs when you quit.",
            "Restart",
            "restart",
          )
        case "failed":
          switch (update.stage) {
            case "check":
              return null
            case "install":
              return offer(
                `Loadpath ${update.version} did not install.`,
                update.error,
                "Restart",
                "restart",
              )
            case "download":
              return offer(
                `Loadpath ${update.version} did not download.`,
                update.error,
                "Install",
                "install",
              )
          }
        case "restarting":
        case "off":
        case "idle":
        case "checking":
          return null
      }
    }
  }
}
