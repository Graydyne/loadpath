import { mkdtempSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { type RunResult, icaclsPrincipals, osFor } from "../src/os.ts"

/** A Windows whose programs are recorded, not run, answering with `reply`. */
const fakeWindows = (reply: (file: string, args: readonly string[]) => RunResult) => {
  const calls: string[][] = []
  const os = osFor("win32", {
    env: { USERNAME: "ada", USERDOMAIN: "DESK", SystemRoot: "D:\\Win" },
    run: (file, args) => {
      calls.push([file, ...args])
      return reply(file, args)
    },
  })
  return { os, calls }
}

const ok: RunResult = { status: 0, output: "" }
const TOKEN = "C:\\Users\\ada\\AppData\\Roaming\\Loadpath\\agent-token-7878"

describe("osFor('win32')", () => {
  it("uses Windows paths and PATH syntax", () => {
    const { os } = fakeWindows(() => ok)
    expect(os.path.join("C:\\a", "Library/bin", "ccx.exe")).toBe("C:\\a\\Library\\bin\\ccx.exe")
    expect(os.searchPath({ Path: "C:\\x;;D:\\y" })).toEqual(["C:\\x", "D:\\y"])
    expect(os.bareEnv()).toEqual({ SystemRoot: "D:\\Win" })
    expect(os.needsExecBit).toBe(false)
  })

  it("stops on Ctrl+C, Ctrl+Break and a closed console: Windows never delivers SIGTERM", () => {
    expect(fakeWindows(() => ok).os.stopSignals).toEqual(["SIGINT", "SIGBREAK", "SIGHUP"])
  })

  it("kills a process tree with taskkill /T /F", () => {
    const { os, calls } = fakeWindows(() => ok)
    os.killTree(4242)
    expect(calls).toEqual([["taskkill", "/pid", "4242", "/T", "/F"]])
  })

  it("restricts a file to the user with an ACL that inherits nothing", () => {
    const { os, calls } = fakeWindows(() => ok)
    os.restrictToUser(TOKEN)
    expect(calls).toEqual([["icacls", TOKEN, "/inheritance:r", "/grant:r", "DESK\\ada:F"]])
  })

  it("throws when icacls fails, so a token is never left readable by others", () => {
    const { os } = fakeWindows(() => ({ status: 5, output: "Access is denied." }))
    expect(() => os.restrictToUser(TOKEN)).toThrow(/Access is denied/)
  })

  it("reads privacy from icacls: private only when the user is the one entry", () => {
    const onlyUser = `${TOKEN} DESK\\ada:(F)\r\n\r\nSuccessfully processed 1 files; Failed processing 0 files\r\n`
    expect(fakeWindows(() => ({ status: 0, output: onlyUser })).os.privacy(TOKEN)).toEqual({
      private: true,
    })
    const inherited = [
      `${TOKEN} NT AUTHORITY\\SYSTEM:(I)(F)`,
      `${" ".repeat(TOKEN.length)} BUILTIN\\Users:(I)(RX)`,
      `${" ".repeat(TOKEN.length)} DESK\\ada:(I)(F)`,
      "",
      "Successfully processed 1 files; Failed processing 0 files",
    ].join("\r\n")
    const privacy = fakeWindows(() => ({ status: 0, output: inherited })).os.privacy(TOKEN)
    expect(privacy).toEqual({
      private: false,
      detail: "NT AUTHORITY\\SYSTEM, BUILTIN\\Users can read it",
      fix: `icacls "${TOKEN}" /inheritance:r /grant:r "DESK\\ada:F"`,
    })
  })

  it("parses icacls entries after the path, up to the blank line", () => {
    const out = `C:\\f A\\b:(F)\n      C\\d:(I)(RX)\n\nSuccessfully processed 1 files`
    expect(icaclsPrincipals(out, "C:\\f")).toEqual(["A\\b", "C\\d"])
  })
})

describe("osFor('darwin')", () => {
  const os = osFor("darwin")

  it("kills the process group the tool leads", () => {
    const killed: [number, string][] = []
    osFor("linux", { kill: (pid, signal) => killed.push([pid, signal]) }).killTree(77)
    expect(killed).toEqual([[-77, "SIGKILL"]])
  })

  it("ignores a process that is already gone", () => {
    const gone = osFor("linux", {
      kill: () => {
        throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" })
      },
    })
    expect(() => gone.killTree(77)).not.toThrow()
  })

  it("restricts a real file to mode 0600 and reports it private", () => {
    const file = join(mkdtempSync(join(tmpdir(), "loadpath-os-")), "secret")
    writeFileSync(file, "x", { mode: 0o644 })
    expect(os.privacy(file)).toEqual({
      private: false,
      detail: "other users can read it (mode 644)",
      fix: `chmod 600 ${file}`,
    })
    os.restrictToUser(file)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(os.privacy(file)).toEqual({ private: true })
  })

  it("splits PATH on colons and stops on SIGINT, SIGTERM and SIGHUP", () => {
    expect(os.searchPath({ PATH: "/usr/bin::/bin" })).toEqual(["/usr/bin", "/bin"])
    expect(os.stopSignals).toEqual(["SIGINT", "SIGTERM", "SIGHUP"])
    expect(os.bareEnv()).toEqual({})
  })
})
