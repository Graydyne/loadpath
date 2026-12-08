import { autoUpdater as squirrel } from "electron"
import { autoUpdater } from "electron-updater"
import type { Clock, UpdaterEvent, UpdaterPort } from "./updates.ts"

/*
 * electron-updater as updates.ts's port. It reads the feed from `<resources>/app-update.yml`,
 * downloads when the person chooses Install (from the blockmap, only the changed blocks, once an earlier update
 * is cached) and hands the zip to Squirrel.Mac, which refuses it unless it is signed by the same
 * Developer ID as this app. Only Squirrel's own "update-downloaded" means ready: electron-updater
 * says downloaded before Squirrel has checked the signature.
 *
 * Channels follow the version: a stable build takes stable releases only; a beta build
 * ("0.3.0-beta.1") also takes prereleases (electron-updater's allowPrerelease default).
 */

const text = (message: unknown) => (message instanceof Error ? message.message : String(message))

export const electronUpdater =
  (log: (line: string) => void) =>
  (listener: (event: UpdaterEvent) => void): UpdaterPort => {
    autoUpdater.logger = {
      info: (m: unknown) => log(`updater: ${text(m)}`),
      warn: (m: unknown) => log(`updater warning: ${text(m)}`),
      error: (m: unknown) => log(`updater error: ${text(m)}`),
    }
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowDowngrade = false
    let found: string | null = null
    autoUpdater.on("update-available", (info) => {
      found = info.version
      listener({ type: "found", version: info.version })
    })
    autoUpdater.on("update-not-available", () => listener({ type: "none" }))
    autoUpdater.on("download-progress", (progress) =>
      listener({ type: "progress", percent: progress.percent }),
    )
    autoUpdater.on("error", (error) => listener({ type: "error", message: text(error) }))
    squirrel.on("update-downloaded", () => {
      if (found !== null) listener({ type: "downloaded", version: found })
    })
    return {
      // A failed check also arrives as an "error" event, which says why.
      check: () => void autoUpdater.checkForUpdates().catch(() => undefined),
      // A failed download also arrives as an "error" event; a second call after one starts again.
      download: () => void autoUpdater.downloadUpdate().catch(() => undefined),
      // Not silent (macOS ignores it); open the new version once installed.
      install: () => autoUpdater.quitAndInstall(false, true),
    }
  }

/** This machine's clock and timers, for the update schedule. */
export const systemClock: Clock = {
  now: () => Date.now(),
  after: (ms, fire) => {
    const timer = setTimeout(fire, ms)
    return () => clearTimeout(timer)
  },
}
