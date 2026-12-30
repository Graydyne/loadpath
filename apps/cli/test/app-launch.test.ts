import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { type AppHello, type LoadpathError, RPC_PROTOCOL, loadpathError } from "@loadpath/contracts"
import { AppVersionMismatch } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { osFor } from "@loadpath/tools"
import {
  type AppLauncher,
  appLauncher,
  autoBackend,
  findApp,
  isCi,
  keptHeadless,
} from "../src/app-launch.ts"

/*
 * `loadpath mcp` in auto mode: drive the app when one answers; when none does and the app is
 * installed, open it in the background and wait for it; otherwise, or in CI, or when it does not
 * answer in time, a headless session that says which. The commands
 * that solve (place.ts) choose the same way. A fake app and launcher stand in:
 * no test opens the person's real app.
 */

const HELLO: AppHello = { version: "0.1.4", protocol: RPC_PROTOCOL, connector: null }
const NOT_RUNNING = loadpathError("AppNotRunning", "No Loadpath app is answering.", "Start it.")

/** An app that answers from the given attempt on (never when null), counting the attempts. */
const fakeApp = (answersFrom: number | null, answer: Result.Result<AppHello, LoadpathError>) => {
  let attempts = 0
  const closed: number[] = []
  return {
    attempts: () => attempts,
    closed,
    attempt: async () => {
      attempts += 1
      const n = attempts
      const up = answersFrom !== null && n >= answersFrom
      return {
        backend: {
          n,
          close: async () => {
            closed.push(n)
          },
        },
        connected: up ? answer : Result.fail(NOT_RUNNING),
      }
    },
  }
}

const fakeLauncher = (app: string | null, refuse: string | null = null) => {
  const started: string[] = []
  const launcher: AppLauncher = {
    find: () => app,
    start: async (path) => {
      started.push(path)
      return refuse
    },
  }
  return { launcher, started }
}

const FAST = { timeoutMs: 200, pollMs: 5 }

describe("loadpath mcp in auto mode", () => {
  it("drives an app that already answers, opening nothing", async () => {
    const app = fakeApp(1, Result.succeed(HELLO))
    const { launcher, started } = fakeLauncher("/Applications/Loadpath.app")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(chosen).toMatchObject({ kind: "bridged", backend: { n: 1 }, opened: null })
    expect(started).toEqual([])
  })

  it("opens the installed app when none answers, then drives it once it does", async () => {
    const app = fakeApp(3, Result.succeed(HELLO))
    const { launcher, started } = fakeLauncher("/Applications/Loadpath.app")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(started).toEqual(["/Applications/Loadpath.app"])
    expect(chosen).toMatchObject({
      kind: "bridged",
      backend: { n: 3 },
      opened: "/Applications/Loadpath.app",
    })
    // The attempts that found no app are let go.
    expect(app.closed).toEqual([1, 2])
  })

  it("drives an app of another version it opened: every tool then says how to match", async () => {
    const mismatch = new AppVersionMismatch({ message: "Another version.", fix: "Update it." })
    const app = fakeApp(2, Result.fail(mismatch))
    const { launcher } = fakeLauncher("/Applications/Loadpath.app")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(chosen).toMatchObject({ kind: "bridged", backend: { n: 2 }, refused: mismatch })
  })

  it("stays headless in CI, opening nothing", async () => {
    const app = fakeApp(null, Result.succeed(HELLO))
    const { launcher, started } = fakeLauncher("/Applications/Loadpath.app")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: true, launcher })
    expect(chosen).toEqual({
      kind: "headless",
      reason: "ci",
      why: expect.stringMatching(/\bCI\b/),
    })
    expect(started).toEqual([])
  })

  it("stays headless when no app is installed", async () => {
    const app = fakeApp(null, Result.succeed(HELLO))
    const { launcher } = fakeLauncher(null)
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(chosen).toEqual({
      kind: "headless",
      reason: "no-app",
      why: expect.stringMatching(/not installed/),
    })
  })

  it("stays headless when the app could not be opened", async () => {
    const app = fakeApp(null, Result.succeed(HELLO))
    const { launcher } = fakeLauncher("/Applications/Loadpath.app", "open: it is damaged")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(chosen).toEqual({
      kind: "headless",
      reason: "no-answer",
      why: expect.stringMatching(/it is damaged/),
    })
  })

  it("opens nothing when something holds the port and lets no agent in, and says so", async () => {
    const locked = loadpathError("AgentTokenMissing", "Its token is nowhere.", "Reconnect Agents.")
    const app = fakeApp(1, Result.fail(locked))
    const { launcher, started } = fakeLauncher("/Applications/Loadpath.app")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(chosen).toMatchObject({ kind: "headless", reason: "no-answer" })
    expect(started).toEqual([])
  })

  it("stays headless when the opened app does not answer in time, and says so", async () => {
    const app = fakeApp(null, Result.succeed(HELLO))
    const { launcher, started } = fakeLauncher("/Applications/Loadpath.app")
    const chosen = await autoBackend({ ...FAST, attempt: app.attempt, ci: false, launcher })
    expect(started).toHaveLength(1)
    expect(chosen).toEqual({
      kind: "headless",
      reason: "no-answer",
      why: expect.stringMatching(/did not answer/),
    })
    expect(app.closed).toHaveLength(app.attempts())
  })
})

describe("--headless and LOADPATH_HEADLESS", () => {
  it("keep a command away from any app; nothing else does", () => {
    expect(keptHeadless(true, {})?.why).toContain("--headless")
    expect(keptHeadless(false, { LOADPATH_HEADLESS: "1" })?.why).toContain("LOADPATH_HEADLESS")
    expect(keptHeadless(false, { LOADPATH_HEADLESS: "0" })).toBeNull()
    expect(keptHeadless(false, {})).toBeNull()
  })
})

describe("CI", () => {
  it("is set by any value but empty, 0 and false", () => {
    for (const on of ["true", "1", "github-actions"]) expect(isCi({ CI: on }), on).toBe(true)
    for (const off of [undefined, "", "0", "false", "FALSE"])
      expect(isCi({ CI: off }), off).toBe(false)
  })
})

describe("which app auto mode opens", () => {
  const home = tempDir("loadpath-app-launch-")
  const system = tempDir("loadpath-applications-")

  it("opens the app this connector ships in, first", () => {
    const resources = join(system, "Elsewhere", "Loadpath.app", "Contents", "Resources")
    mkdirSync(resources, { recursive: true })
    mkdirSync(join(system, "Loadpath.app"), { recursive: true })
    expect(
      findApp({
        install: { kind: "app", resources, command: join(resources, "cli", "loadpath") },
        home,
        applications: [system],
      }),
    ).toBe(join(system, "Elsewhere", "Loadpath.app"))
  })

  it("else the one in the person's Applications, then the system's", () => {
    const source = { kind: "source", node: "node", script: "loadpath.js" } as const
    expect(findApp({ install: source, home, applications: [system] })).toBe(
      join(system, "Loadpath.app"),
    )
    mkdirSync(join(home, "Applications", "Loadpath.app"), { recursive: true })
    expect(findApp({ install: source, home, applications: [system] })).toBe(
      join(home, "Applications", "Loadpath.app"),
    )
  })

  it("finds none when it is nowhere", () => {
    const source = { kind: "source", node: "node", script: "loadpath.js" } as const
    expect(
      findApp({ install: source, home: tempDir("loadpath-empty-"), applications: [] }),
    ).toBeNull()
  })
})

// Windows and Linux have no `open -g`: the app this connector ships in is started directly. The
// connector runs as Node (its launcher set ELECTRON_RUN_AS_NODE), and the app must not: started
// with that variable it would run as Node too, with no window and no server.
describe("opening the app on Windows and Linux", () => {
  const started: { file: string; env: Readonly<Record<string, string | undefined>> }[] = []
  const os = (name: "linux" | "win32") =>
    osFor(name, {
      startDetached: async (file, env) => {
        started.push({ file, env })
        return null
      },
    })
  const env = {
    PATH: "/usr/bin",
    ELECTRON_RUN_AS_NODE: "1",
    LOADPATH_APP_RESOURCES: "/opt/Loadpath/resources",
    LOADPATH_APP_COMMAND: "/usr/bin/loadpath",
    LOADPATH_USER_DATA: "/tmp/user data",
  }
  const linuxApp = {
    kind: "app",
    resources: "/opt/Loadpath/resources",
    command: "/usr/bin/loadpath",
  } as const

  it("finds the app beside the connector's resources", () => {
    const linux = appLauncher(
      os("linux"),
      linuxApp,
      env,
      (p) => p === "/opt/Loadpath/loadpath-desktop",
    )
    expect(linux.find()).toBe("/opt/Loadpath/loadpath-desktop")
    const programs = "C:\\Users\\José Ñ\\AppData\\Local\\Programs\\Loadpath"
    const windows = appLauncher(
      os("win32"),
      {
        kind: "app",
        resources: `${programs}\\resources`,
        command: `${programs}\\resources\\cli\\loadpath.cmd`,
      },
      env,
      (p) => p === `${programs}\\Loadpath.exe`,
    )
    expect(windows.find()).toBe(`${programs}\\Loadpath.exe`)
    // From a checkout there is no app to open.
    const source = { kind: "source", node: "node", script: "loadpath.js" } as const
    expect(appLauncher(os("linux"), source, env, () => true).find()).toBeNull()
  })

  it("starts it as the app, not as Node, keeping the user-data folder", async () => {
    started.length = 0
    const launcher = appLauncher(os("linux"), linuxApp, env, () => true)
    expect(await launcher.start("/opt/Loadpath/loadpath-desktop")).toBeNull()
    expect(started).toEqual([
      {
        file: "/opt/Loadpath/loadpath-desktop",
        env: { PATH: "/usr/bin", LOADPATH_USER_DATA: "/tmp/user data" },
      },
    ])
  })
})
