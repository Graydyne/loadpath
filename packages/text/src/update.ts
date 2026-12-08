import { type UpdateView, commandText } from "@loadpath/contracts"

/*
 * The desktop app's update in words, for agents, terminals and `loadpath doctor`: one sentence or
 * two, the version first.
 */

const ASK = commandText({ cmd: "app.update", restart: true })

/** "Update ready: Loadpath 0.2.0 (running 0.1.0). …" */
export const formatUpdate = ({ running, update }: UpdateView): string => {
  switch (update.state) {
    case "off":
      return `Loadpath ${running}. ${update.reason}`
    case "idle":
      return update.checkedAt === null
        ? `Loadpath ${running}; it has not checked for an update yet.`
        : `Loadpath ${running} is up to date.`
    case "checking":
      return `Loadpath ${running}; checking for an update.`
    case "available":
      return `Loadpath ${update.version} is available (running ${running}). The user installs it from the title bar.`
    case "downloading":
      return `Loadpath ${running}; downloading ${update.version} (${update.percent}%).`
    case "ready":
      return update.asked === null
        ? `Update ready: Loadpath ${update.version} (running ${running}). It installs when the user restarts or quits Loadpath; ${ASK} asks them to restart.`
        : `Update ready: Loadpath ${update.version} (running ${running}). ${update.asked.by} asked the user to restart; it is their choice when.`
    case "restarting":
      return `Loadpath is restarting to install ${update.version}.`
    case "failed":
      switch (update.stage) {
        case "check":
          return `Loadpath ${running}; the last update check failed (${update.error}). It tries again by itself.`
        case "download":
          return `Loadpath ${running}; downloading ${update.version} failed (${update.error}). The user can retry from the title bar.`
        case "install":
          return `Loadpath ${running}; installing ${update.version} failed (${update.error}). The user can retry from the title bar.`
      }
  }
}
