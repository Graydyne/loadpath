import type { Author, UpdateView } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  CHECK_EVERY_MS,
  FIRST_CHECK_MS,
  RETRY_AFTER_MS,
  type UpdateSource,
  type UpdaterEvent,
  createUpdates,
  updateSource,
} from "../src/updates/updates.ts"
import { holdRestart } from "../src/updates/restart.ts"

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
  } = {},
) => {
  const clock = testClock()
  const updater: { emit: (event: UpdaterEvent) => void } = { emit: () => undefined }
  const calls = { checks: 0, installs: 0, saved: 0 }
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
  })
  return { clock, updates, calls, changes, emit: (e: UpdaterEvent) => updater.emit(e) }
}

const toReady = (t: ReturnType<typeof setup>) => {
  t.updates.start()
  t.clock.advance(FIRST_CHECK_MS)
  t.emit({ type: "found", version: "0.2.0" })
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

  it("follows a download to ready, and stops checking once one is ready", () => {
    const t = setup()
    t.updates.start()
    t.clock.advance(FIRST_CHECK_MS)
    t.emit({ type: "found", version: "0.2.0" })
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
      error: "net::ERR_INTERNET_DISCONNECTED",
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
    expect(t.changes.map((v) => v.update.state)).toEqual(["checking", "available", "ready"])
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
    expect(t.calls).toEqual({ checks: 1, saved: 1, installs: 1 })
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

const connect = () => ({ check: () => undefined, install: () => undefined })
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
    expect(off({ platform: "win32", isPackaged: true, hasFeed: true })).toBe(
      "Loadpath updates itself on macOS only, for now.",
    )
  })
})
