import { type Author, type UpdateView, RELEASE_REPO, releaseNotesUrl } from "@loadpath/contracts"
import { RELEASE_REPO as FEED_REPO } from "@loadpath/packaging/update-feed"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  CHECK_EVERY_MS,
  FIRST_CHECK_MS,
  RESTART_TIMEOUT_MS,
  RETRY_AFTER_MS,
  type UpdateSource,
  type UpdaterEvent,
  createUpdates,
  updateSource,
} from "../src/updates/updates.ts"
import { holdRestart } from "../src/updates/restart.ts"
import { fakeUpdater } from "../src/updates/fake.ts"

/*
 * The app's updates as main wires them, with electron-updater, the clock and the restart checks
 * replaced by stand-ins: when it checks, what each answer does to the state, and when a restart
 * goes ahead.
 */

/** A clock whose timers fire only when the test moves time on. */
const testClock = () => {
  let now = Date.parse("2026-12-07T10:00:00.000Z")
  let timers: { at: number; fire: () => void }[] = []
  return {
    now: () => now,
    after: (ms: number, fire: () => void) => {
      const timer = { at: now + ms, fire }
      timers.push(timer)
      return () => {
        timers = timers.filter((t) => t !== timer)
      }
    },
    advance: (ms: number) => {
      now += ms
      const due = timers.filter((t) => t.at <= now)
      timers = timers.filter((t) => t.at > now)
      for (const t of due) t.fire()
    },
    pending: () => timers.length,
  }
}

const setup = (
  options: {
    readonly source?: "off"
    readonly hold?: () => Promise<string | null>
    readonly skipped?: string
  } = {},
) => {
  const clock = testClock()
  const updater: { emit: (event: UpdaterEvent) => void } = { emit: () => undefined }
  const calls = { checks: 0, downloads: 0, installs: 0, saved: 0 }
  let skipped = options.skipped ?? null
  const source: UpdateSource =
    options.source === "off"
      ? { kind: "off", reason: "Loadpath runs from source here, so it does not update itself." }
      : {
          kind: "on",
          connect: (listener) => {
            updater.emit = listener
            return {
              check: () => {
                calls.checks += 1
              },
              download: () => {
                calls.downloads += 1
              },
              install: () => {
                calls.installs += 1
              },
            }
          },
        }
  const changes: UpdateView[] = []
  const updates = createUpdates({
    running: "0.1.0",
    source,
    clock,
    log: () => undefined,
    onChange: (view) => changes.push(view),
    holdRestart: options.hold ?? (() => Promise.resolve(null)),
    beforeRestart: async () => {
      calls.saved += 1
    },
    skipped: () => skipped,
    skip: (version) => {
      skipped = version
    },
  })
  return {
    clock,
    updates,
    calls,
    changes,
    emit: (e: UpdaterEvent) => updater.emit(e),
    skipped: () => skipped,
  }
}

const toReady = (t: ReturnType<typeof setup>) => {
  t.updates.start()
  t.clock.advance(FIRST_CHECK_MS)
  t.emit({ type: "found", version: "0.2.0" })
  t.updates.download()
  t.emit({ type: "downloaded", version: "0.2.0" })
}

const claude: Author = { kind: "agent", name: "Claude" }
const maya: Author = { kind: "human", name: "Maya" }

describe("checking for updates", () => {
  it("checks a moment after start-up, never at once, then every few hours", () => {
    const t = setup()
    t.updates.start()
    expect(t.calls.checks).toBe(0)
    t.clock.advance(FIRST_CHECK_MS)
    expect(t.calls.checks).toBe(1)
    expect(t.updates.view().update.state).toBe("checking")
    t.emit({ type: "none" })
    expect(t.updates.view().update).toEqual({
      state: "idle",
      checkedAt: new Date(t.clock.now()).toISOString(),
    })
    t.clock.advance(CHECK_EVERY_MS - 1)
    expect(t.calls.checks).toBe(1)
    t.clock.advance(1)
    expect(t.calls.checks).toBe(2)
  })

  it("offers a newer version and downloads it only when the person chooses Install", () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "found", version: "0.2.0" })
    expect(t.updates.view().update).toEqual({ state: "available", version: "0.2.0" })
    expect(t.calls.downloads).toBe(0)
    t.updates.download()
    t.updates.download()
    expect(t.calls.downloads).toBe(1)
    t.emit({ type: "progress", percent: 30 })
    expect(t.updates.view().update).toEqual({
      state: "downloading",
      version: "0.2.0",
      percent: 30,
    })
    t.emit({ type: "downloaded", version: "0.2.0" })
    expect(t.updates.view().update).toEqual({ state: "ready", version: "0.2.0", asked: null })
    t.clock.advance(CHECK_EVERY_MS * 3)
    expect(t.calls.checks).toBe(1)
  })

  it("keeps a failure quiet and tries again later", () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "error", message: "net::ERR_INTERNET_DISCONNECTED" })
    expect(t.updates.view().update).toEqual({
      state: "failed",
      stage: "check",
      error:
        "Loadpath could not reach the update server. Check the internet connection, then retry.",
      retryAt: new Date(t.clock.now() + RETRY_AFTER_MS).toISOString(),
    })
    t.clock.advance(RETRY_AFTER_MS)
    expect(t.calls.checks).toBe(2)
    expect(t.updates.view().update.state).toBe("checking")
  })

  it("says a refused signature plainly, and does not offer that update", () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "found", version: "0.2.0" })
    t.updates.download()
    t.emit({
      type: "error",
      message:
        "Code signature at URL file:///x/Loadpath.app/ did not pass validation: code failed to satisfy specified code requirement(s)",
    })
    const { update } = t.updates.view()
    expect(update.state).toBe("failed")
    expect(update.state === "failed" && update.error).toBe(
      "The downloaded update was refused: it is not signed by the same developer as this app.",
    )
  })

  it("tells main of every change, once each", () => {
    const t = setup()
    toReady(t)
    expect(t.changes.map((v) => v.update.state)).toEqual([
      "checking",
      "available",
      "downloading",
      "ready",
    ])
  })

  it("shows a failed download, and Retry downloads the same version again", () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "found", version: "0.2.0" })
    t.updates.download()
    t.emit({ type: "error", message: "net::ERR_CONNECTION_RESET" })
    expect(t.updates.view().update).toMatchObject({
      state: "failed",
      stage: "download",
      version: "0.2.0",
    })
    t.updates.download()
    expect(t.calls.downloads).toBe(2)
    expect(t.updates.view().update).toEqual({ state: "downloading", version: "0.2.0", percent: 0 })
  })

  it("skips a version for good: it is not offered again, a newer one is", () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "found", version: "0.2.0" })
    t.updates.skip()
    expect(t.skipped()).toBe("0.2.0")
    expect(t.updates.view().update.state).toBe("idle")
    t.clock.advance(CHECK_EVERY_MS)
    expect(t.calls.checks).toBe(2)
    t.emit({ type: "found", version: "0.2.0" })
    expect(t.updates.view().update.state).toBe("idle")
    t.clock.advance(CHECK_EVERY_MS)
    t.emit({ type: "found", version: "0.3.0" })
    expect(t.updates.view().update).toEqual({ state: "available", version: "0.3.0" })
  })

  it("a version skipped in an earlier launch stays skipped", () => {
    const t = setup({ skipped: "0.2.0" })
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "found", version: "0.2.0" })
    expect(t.updates.view().update.state).toBe("idle")
  })

  it("does nothing at all in a build that does not update", () => {
    const t = setup({ source: "off" })
    t.updates.start()
    t.clock.advance(CHECK_EVERY_MS * 2)
    expect(t.clock.pending()).toBe(0)
    expect(t.updates.view()).toEqual({
      running: "0.1.0",
      update: {
        state: "off",
        reason: "Loadpath runs from source here, so it does not update itself.",
      },
    })
  })
})

describe("restarting to update", () => {
  it("refuses when nothing is ready", async () => {
    const t = setup()
    t.updates.start()
    expect(await t.updates.restart()).toEqual({
      state: "refused",
      reason: "No update is ready to install yet.",
    })
    expect(t.calls.installs).toBe(0)
  })

  it("keeps the tabs, then installs", async () => {
    const t = setup()
    toReady(t)
    expect(await t.updates.restart()).toEqual({ state: "restarting" })
    expect(t.calls).toEqual({ checks: 1, downloads: 1, saved: 1, installs: 1 })
    expect(t.updates.view().update).toEqual({ state: "restarting", version: "0.2.0" })
  })

  it("stays ready when something holds the restart back", async () => {
    const t = setup({ hold: () => Promise.resolve("Bracket is running.") })
    toReady(t)
    expect(await t.updates.restart()).toEqual({ state: "refused", reason: "Bracket is running." })
    expect(t.calls.installs).toBe(0)
    expect(t.calls.saved).toBe(0)
    expect(t.updates.view().update.state).toBe("ready")
  })

  // The founder saw "Restarting…" spin for good: installing began, the app never quit (a stand-in
  // feed, or Squirrel refusing the update), and nothing ever left "restarting".
  it("leaves Restarting with a plain error when the app has not restarted in time", async () => {
    const t = setup()
    toReady(t)
    expect(await t.updates.restart()).toEqual({ state: "restarting" })
    t.clock.advance(RESTART_TIMEOUT_MS - 1)
    expect(t.updates.view().update.state).toBe("restarting")
    t.clock.advance(1)
    expect(t.updates.view().update).toMatchObject({
      state: "failed",
      stage: "install",
      version: "0.2.0",
      error: "Loadpath did not restart to install it. Try again, or quit and reopen Loadpath.",
    })
    // Retry restarts again from the download it has; nothing is checked or downloaded anew.
    expect(await t.updates.restart()).toEqual({ state: "restarting" })
    expect(t.calls).toMatchObject({ checks: 1, downloads: 1, installs: 2 })
    t.clock.advance(CHECK_EVERY_MS)
    expect(t.calls.checks).toBe(1)
  })

  it("says a refused install plainly, and keeps it for Retry", async () => {
    const t = setup()
    toReady(t)
    await t.updates.restart()
    t.emit({ type: "error", message: "Code signature at URL file:///x did not pass validation" })
    expect(t.updates.view().update).toMatchObject({ state: "failed", stage: "install" })
    t.clock.advance(CHECK_EVERY_MS)
    expect(t.calls.checks).toBe(1)
    expect(t.updates.view().update).toMatchObject({ state: "failed", stage: "install" })
  })

  it("restarts once for two presses at once", async () => {
    const t = setup()
    toReady(t)
    const both = await Promise.all([t.updates.restart(), t.updates.restart()])
    expect(both).toEqual([{ state: "restarting" }, { state: "restarting" }])
    expect(t.calls.installs).toBe(1)
  })
})

describe("an agent and the update", () => {
  it("reads the state", () => {
    const t = setup()
    toReady(t)
    expect(t.updates.host.update()).toEqual({
      running: "0.1.0",
      update: { state: "ready", version: "0.2.0", asked: null },
    })
  })

  it("only asks the person to restart; the app keeps running", async () => {
    const t = setup()
    toReady(t)
    const answer = await t.updates.host.restartToUpdate(claude)
    expect(Result.getOrThrow(answer).update).toEqual({
      state: "ready",
      version: "0.2.0",
      asked: { by: "Claude", at: new Date(t.clock.now()).toISOString() },
    })
    expect(t.calls.installs).toBe(0)
    t.updates.answered()
    expect(t.updates.view().update).toEqual({ state: "ready", version: "0.2.0", asked: null })
  })

  it("is told there is nothing to restart for while nothing is ready", async () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    const answer = await t.updates.host.restartToUpdate(claude)
    expect(Result.isFailure(answer) && answer.failure._tag).toBe("NoUpdate")
  })

  it("a person's request restarts, through the same checks", async () => {
    const t = setup({ hold: () => Promise.resolve("Bracket is running.") })
    toReady(t)
    const answer = await t.updates.host.restartToUpdate(maya)
    expect(Result.isFailure(answer) && answer.failure._tag).toBe("Busy")
    expect(t.calls.installs).toBe(0)
  })
})

const guard = (go: boolean) => {
  const asked = { count: 0 }
  return {
    asked,
    unsaved: {
      needsPrompt: () => true,
      confirm: async () => {
        asked.count += 1
        return go
      },
    },
  }
}

describe("what holds a restart back", () => {
  it("a run in any tab, without asking about unsaved changes first", async () => {
    const g = guard(true)
    expect(await holdRestart({ running: () => "Bracket", unsaved: g.unsaved })).toBe(
      "Bracket is running. Restart when it finishes; the update also installs when you quit.",
    )
    expect(g.asked.count).toBe(0)
  })

  it("unsaved changes the person did not answer for", async () => {
    const g = guard(false)
    expect(await holdRestart({ running: () => null, unsaved: g.unsaved })).toBe(
      "Restart cancelled. The update installs when you quit.",
    )
    expect(g.asked.count).toBe(1)
  })

  it("nothing, once each unsaved tab is saved or let go", async () => {
    const g = guard(true)
    expect(await holdRestart({ running: () => null, unsaved: g.unsaved })).toBeNull()
  })
})

const connect = () => ({
  check: () => undefined,
  download: () => undefined,
  install: () => undefined,
})
const off = (input: Parameters<typeof updateSource>[0]) => {
  const source = updateSource(input, connect)
  return source.kind === "off" ? source.reason : null
}

describe("which builds update themselves", () => {
  it("a signed macOS release: it carries an update feed", () => {
    expect(off({ platform: "darwin", isPackaged: true, hasFeed: true })).toBeNull()
  })

  it("nothing else, each saying why without an error", () => {
    expect(off({ platform: "darwin", isPackaged: false, hasFeed: false })).toBe(
      "Loadpath runs from source here, so it does not update itself.",
    )
    expect(off({ platform: "darwin", isPackaged: true, hasFeed: false })).toBe(
      "This build is not a signed release, so it does not update itself.",
    )
    // Windows and Linux builds are unsigned and carry no feed yet (packaging/PLATFORMS.md): even
    // one given a feed by hand stays off, so an unsigned update is never offered there.
    for (const platform of ["win32", "linux"] as const)
      expect(off({ platform, isPackaged: true, hasFeed: true })).toBe(
        "Loadpath updates itself on macOS only, for now.",
      )
  })
})

describe("the release notes link", () => {
  it("points at the repository the update feed reads", () => {
    expect(RELEASE_REPO).toEqual(FEED_REPO)
    expect(releaseNotesUrl("0.2.0")).toBe(
      "https://github.com/Graydyne/loadpath/releases/tag/v0.2.0",
    )
  })
})

describe("the stand-in feed (LOADPATH_FAKE_UPDATE)", () => {
  it("offers its version, fails the first download when asked, then installs nothing", () => {
    const logged: string[] = []
    const t = setup()
    const clock = t.clock
    const seen: UpdaterEvent[] = []
    const port = fakeUpdater({ version: "0.9.0", failFirstDownload: true }, clock, (l) =>
      logged.push(l),
    )((e) => seen.push(e))
    port.check()
    clock.advance(300)
    expect(seen).toEqual([{ type: "found", version: "0.9.0" }])
    port.download()
    for (let i = 0; i < 6; i++) clock.advance(300)
    expect(seen.at(-1)?.type).toBe("error")
    port.download()
    for (let i = 0; i < 12; i++) clock.advance(300)
    expect(seen.at(-1)).toEqual({ type: "downloaded", version: "0.9.0" })
    port.install()
    expect(logged).toEqual(["stand-in feed: would install 0.9.0 and restart"])
  })
})
