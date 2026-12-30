import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { connectHint, runningClient } from "../src/agent-hint.ts"

/* An agent on the CLI whose client has no Loadpath connection hears of it once, not on every call. */

const setting = (env: Record<string, string>) => {
  const home = tempDir("loadpath-hint-")
  const cwd = join(home, "work")
  mkdirSync(join(home, ".claude"), { recursive: true })
  mkdirSync(cwd)
  const options = {
    machine: { home, platform: "darwin" as const, env },
    cwd,
    dir: join(home, ".loadpath"),
  }
  return {
    hint: () => connectHint(options),
    write: (path: string, value: unknown) => writeFileSync(join(home, path), JSON.stringify(value)),
  }
}
const server = { mcpServers: { loadpath: { command: "loadpath", args: ["mcp"] } } }

describe("the hint to connect an agent", () => {
  it("names the setup command for the client running the CLI, once a day", () => {
    const { hint } = setting({ CLAUDECODE: "1" })
    expect(hint()).toContain("`loadpath mcp setup claude`")
    expect(hint()).toBeNull()
  })

  it("is not given to a person, nor to a client already connected in any way", () => {
    expect(setting({}).hint()).toBeNull()
    for (const [path, value] of [
      [".claude.json", server],
      ["work/.mcp.json", server],
      [".claude/settings.json", { enabledPlugins: { "loadpath@loadpath": true } }],
    ] as const) {
      const s = setting({ CLAUDECODE: "1" })
      s.write(path, value)
      expect(s.hint(), path).toBeNull()
    }
  })

  it("knows each terminal client", () => {
    expect(runningClient({ GEMINI_CLI: "1" })).toBe("gemini")
    expect(runningClient({ CODEX_THREAD_ID: "x" })).toBe("codex")
    expect(runningClient({ CURSOR_AGENT: "1" })).toBe("cursor")
  })
})
