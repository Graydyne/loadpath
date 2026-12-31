import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { type LaunchInput, parseLaunch } from "../src/launch.ts"

const fromRepo: LaunchInput = {
  env: {},
  argv: ["electron", "."],
  isPackaged: false,
  appPath: "/repo/apps/desktop",
  resourcesPath: "/electron/resources",
  documentsPath: "/home/me/Documents",
  platform: "darwin",
}

describe("parseLaunch", () => {
  it("runs the built web app with repo samples and tools, and projects in an ignored folder", () => {
    const launch = parseLaunch(fromRepo)
    expect(launch).toEqual({
      ok: true,
      config: {
        renderer: { kind: "dist", root: join("/repo", "apps", "web", "dist") },
        // Never examples/: every study saves itself as a project, which must not land in git.
        workDir: join("/repo", ".loadpath-dev", "Projects"),
        projectsFixed: false,
        tools: { prefix: null, root: "/repo" },
        samplesDir: join("/repo", "examples"),
        connector: `node ${join("/repo", "apps", "cli", "bin", "loadpath.js")}`,
        // What Connect writes into an agent's config: the checkout's CLI, run by Node.
        connectorLaunch: {
          command: "node",
          args: [join("/repo", "apps", "cli", "bin", "loadpath.js"), "mcp"],
        },
        agentPort: 7878,
        screenshot: null,
        fakeUpdate: null,
      },
    })
  })

  it("listens for agents on a port of its own from source, and never in an installed app", () => {
    const env = { LOADPATH_AGENT_PORT: "7990" }
    const dev = parseLaunch({ ...fromRepo, env })
    expect(dev.ok && dev.config.agentPort).toBe(7990)
    const installed = parseLaunch({ ...fromRepo, isPackaged: true, env })
    expect(installed.ok && installed.config.agentPort).toBe(7878)
    expect(parseLaunch({ ...fromRepo, env: { LOADPATH_AGENT_PORT: "x" } }).ok).toBe(false)
  })

  it("offers a stand-in update from source, and never in an installed app", () => {
    const env = { LOADPATH_FAKE_UPDATE: "0.9.0,fail" }
    const dev = parseLaunch({ ...fromRepo, env })
    expect(dev.ok && dev.config.fakeUpdate).toEqual({
      version: "0.9.0",
      failFirstDownload: true,
      offline: false,
    })
    const plain = parseLaunch({ ...fromRepo, env: { LOADPATH_FAKE_UPDATE: "0.9.0" } })
    expect(plain.ok && plain.config.fakeUpdate).toEqual({
      version: "0.9.0",
      failFirstDownload: false,
      offline: false,
    })
    const offline = parseLaunch({ ...fromRepo, env: { LOADPATH_FAKE_UPDATE: "0.9.0,offline" } })
    expect(offline.ok && offline.config.fakeUpdate).toMatchObject({ offline: true })
    const installed = parseLaunch({ ...fromRepo, isPackaged: true, env })
    expect(installed.ok && installed.config.fakeUpdate).toBeNull()
    expect(parseLaunch({ ...fromRepo, env: { LOADPATH_FAKE_UPDATE: "latest" } }).ok).toBe(false)
  })

  it("uses bundled resources, tools and ~/Documents/Loadpath when packaged", () => {
    const launch = parseLaunch({ ...fromRepo, isPackaged: true })
    expect(launch).toMatchObject({
      ok: true,
      config: {
        renderer: { kind: "dist", root: join("/electron/resources", "web") },
        workDir: join("/home/me/Documents", "Loadpath"),
        tools: { prefix: join("/electron/resources", "tools"), root: null },
        samplesDir: join("/electron/resources", "samples"),
        // The launcher packaging/src/cli-launcher.ts writes, named to agents of another protocol.
        connector: join("/electron/resources", "cli", "loadpath"),
        connectorLaunch: { command: join("/electron/resources", "cli", "loadpath"), args: ["mcp"] },
      },
    })
  })

  // The Windows launcher is loadpath.cmd, and an MCP client starts it through cmd: a config that
  // named `<resources>\cli\loadpath` would start nothing (no such file, and no batch file runs
  // without a shell).
  it("connects agents to the Windows app's batch file through cmd", () => {
    const resources = "C:\\Users\\José Ñ\\AppData\\Local\\Programs\\Loadpath\\resources"
    const launch = parseLaunch({
      ...fromRepo,
      platform: "win32",
      isPackaged: true,
      resourcesPath: resources,
      documentsPath: "C:\\Users\\José Ñ\\Documents",
    })
    const cmd = `${resources}\\cli\\loadpath.cmd`
    expect(launch).toMatchObject({
      ok: true,
      config: {
        workDir: "C:\\Users\\José Ñ\\Documents\\Loadpath",
        tools: { prefix: `${resources}\\tools`, root: null },
        samplesDir: `${resources}\\samples`,
        connector: cmd,
        connectorLaunch: { command: "cmd", args: ["/d", "/c", cmd, "mcp"] },
      },
    })
  })

  it("keeps studies in LOADPATH_STUDY_DIR when given, packaged or not", () => {
    for (const isPackaged of [true, false]) {
      const launch = parseLaunch({ ...fromRepo, isPackaged, env: { LOADPATH_STUDY_DIR: "/tmp/s" } })
      expect(launch.ok && launch.config.workDir).toBe("/tmp/s")
    }
  })

  it("loads only its own pages when installed: the page in the window acts as the person", () => {
    const launched = parseLaunch({
      ...fromRepo,
      isPackaged: true,
      argv: ["Loadpath", "--dev"],
      env: { LOADPATH_WEB_URL: "http://127.0.0.1:3000" },
    })
    expect(launched).toMatchObject({ ok: true, config: { renderer: { kind: "dist" } } })
  })

  it("loads the Vite dev server with --dev or LOADPATH_WEB_URL", () => {
    const dev = parseLaunch({ ...fromRepo, argv: ["electron", ".", "--dev"] })
    expect(dev.ok && dev.config.renderer).toEqual({
      kind: "dev",
      url: new URL("http://127.0.0.1:5178/"),
    })
    const custom = parseLaunch({ ...fromRepo, env: { LOADPATH_WEB_URL: "http://localhost:3000" } })
    expect(custom.ok && custom.config.renderer).toEqual({
      kind: "dev",
      url: new URL("http://localhost:3000/"),
    })
  })

  it("rejects a dev URL that is not http(s)", () => {
    expect(parseLaunch({ ...fromRepo, env: { LOADPATH_WEB_URL: "file:///etc" } })).toEqual({
      ok: false,
      error: 'LOADPATH_WEB_URL must be an http(s) URL, got "file:///etc".',
    })
  })
})
