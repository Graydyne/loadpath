import type { FakeUpdate } from "../launch.ts"
import { isNewer } from "./latest.ts"
import type { Clock, UpdaterEvent, UpdaterPort } from "./updates.ts"

/*
 * A stand-in for electron-updater when Loadpath runs from source with LOADPATH_FAKE_UPDATE: every
 * check finds that version when it is newer than the running one (the running version itself, say
 * LOADPATH_FAKE_UPDATE=0.1.10, is an up-to-date check), a download counts up to 100% in a few seconds (the first one fails at
 * 40% with ",fail"), and installing only logs. Nothing is fetched, written or installed, so the
 * update in the title bar can be tried without a signed release or the real feed.
 */

const STEP_MS = 300

export const fakeUpdater =
  (fake: FakeUpdate, running: string, clock: Clock, log: (line: string) => void) =>
  (listener: (event: UpdaterEvent) => void): UpdaterPort => {
    let failNext = fake.failFirstDownload
    let cancel: (() => void) | null = null
    const tick = (percent: number) => {
      if (failNext && percent >= 40) {
        failNext = false
        listener({ type: "error", message: "net::ERR_CONNECTION_RESET (stand-in feed)" })
        return
      }
      if (percent >= 100) {
        listener({ type: "downloaded", version: fake.version })
        return
      }
      listener({ type: "progress", percent })
      cancel = clock.after(STEP_MS, () => tick(percent + 10))
    }
    return {
      check: () => {
        clock.after(STEP_MS, () =>
          listener(
            fake.offline
              ? { type: "error", message: "net::ERR_INTERNET_DISCONNECTED (stand-in feed)" }
              : isNewer(fake.version, running)
                ? { type: "found", version: fake.version }
                : { type: "none" },
          ),
        )
      },
      download: () => {
        cancel?.()
        tick(0)
      },
      install: () => log(`stand-in feed: would install ${fake.version} and restart`),
    }
  }
