import { spawn, spawnSync } from "node:child_process"
import { statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import {
  type AgentEndpoint,
  type RunResult,
  currentOs,
  icaclsPrincipals,
  osFor,
} from "../src/os.ts"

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
    const file = join(tempDir("loadpath-os-"), "secret")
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

const bytes = (endpoint: AgentEndpoint) =>
  endpoint.kind === "none" ? 0 : Buffer.byteLength(endpoint.path)

describe("the agent token endpoint", () => {
  // A socket's path must fit sockaddr_un: 103 bytes on macOS, 107 on Linux. A longer one fails to
  // open with "EINVAL: invalid argument", which a person was once shown.
  describe("where the folder's path is too long for a socket", () => {
    const CACHE = "/var/folders/34/z1z70rdn7f78skw26wq0z6fh0000gn/C/"
    const SUPPORT = "Library/Application Support/Loadpath"
    const mac = (isPrivate = true) =>
      osFor("darwin", {
        run: () => ({ status: 0, output: `${CACHE}\n` }),
        uid: () => 501,
        ownedPrivately: () => isPrivate,
      })

    const at = (length: number) =>
      mac().agentEndpoint(`/${"u".repeat(length - 1)}/${SUPPORT}`, 65535)

    it("keeps the socket beside the token for a home path of up to 51 bytes", () => {
      expect(at(51)).toMatchObject({ dir: expect.stringMatching(/\/Loadpath\/ipc$/) })
      expect(bytes(at(51))).toBeLessThanOrEqual(103)
      expect(at(52)).toMatchObject({ dir: expect.not.stringMatching(/\/Loadpath\/ipc$/) })
    })

    it("uses the folder the OS keeps for this user alone, one per token folder", () => {
      const network = `/Network/Servers/files.example-university.edu/Volumes/Homes/maya/${SUPPORT}`
      const accents = `/Users/${"é".repeat(40)}/${SUPPORT}`
      const [a, b] = [network, accents].map((dir) => mac().agentEndpoint(dir, 65535))
      for (const endpoint of [a, b]) {
        expect(endpoint).toMatchObject({
          kind: "socket",
          dir: expect.stringMatching(new RegExp(`^${CACHE}loadpath-[0-9a-f]{16}$`)),
        })
        expect(bytes(endpoint as AgentEndpoint)).toBeLessThanOrEqual(103)
      }
      expect(a).not.toEqual(b)
      expect(mac().agentEndpoint(`${network}/`, 65535)).toEqual(a)
      const linux = osFor("linux", {
        uid: () => 1000,
        ownedPrivately: (d) => d === "/run/user/1000",
      })
      expect(linux.agentEndpoint(network, 65535)).toMatchObject({
        dir: expect.stringMatching(/^\/run\/user\/1000\/loadpath-[0-9a-f]{16}$/),
      })
    })

    it("opens none where that folder is missing or others may enter it", () => {
      const long = `/${"u".repeat(120)}`
      expect(mac(false).agentEndpoint(long, 7878)).toMatchObject({ kind: "none" })
      const none = osFor("darwin", {
        run: () => ({ status: 1, output: "" }),
        ownedPrivately: () => true,
      })
      expect(none.agentEndpoint(long, 7878)).toMatchObject({ kind: "none" })
    })
  })

  it("is a socket in a folder of its own beside the token file on macOS and Linux", () => {
    for (const name of ["darwin", "linux"] as const) {
      expect(osFor(name).agentEndpoint("/home/ada/.loadpath", 7878)).toEqual({
        kind: "socket",
        dir: "/home/ada/.loadpath/ipc",
        path: "/home/ada/.loadpath/ipc/7878.sock",
      })
    }
  })

  it("is a named pipe on Windows, one per token folder and port", () => {
    const os = osFor("win32", { env: { USERNAME: "ada" } })
    const a = os.agentEndpoint("C:\\Users\\ada\\AppData\\Roaming\\Loadpath", 7878)
    expect(a).toEqual({
      kind: "pipe",
      path: expect.stringMatching(/^\\\\\.\\pipe\\loadpath-[0-9a-f]{16}-7878$/),
    })
    // The same folder spelled in another case is the same folder on Windows.
    expect(os.agentEndpoint("c:\\users\\ada\\appdata\\roaming\\loadpath", 7878)).toEqual(a)
    expect(os.agentEndpoint("C:\\Users\\bo\\AppData\\Roaming\\Loadpath", 7878)).not.toEqual(a)
  })
})

describe("the process listening on a port", () => {
  it("is named by lsof on macOS and Linux", () => {
    const calls: string[][] = []
    const os = osFor("darwin", {
      run: (file, args) => {
        calls.push([file, ...args])
        return { status: 0, output: "p94894\ncLoadpath\nf70\n" }
      },
    })
    expect(os.listeningProcess(7878)).toEqual({ pid: 94894, command: "Loadpath" })
    expect(calls).toEqual([["lsof", "-nP", "-iTCP:7878", "-sTCP:LISTEN", "-Fpc"]])
  })

  it("is unknown when lsof finds nothing or is missing", () => {
    expect(osFor("linux", { run: () => ({ status: 1, output: "" }) }).listeningProcess(7878)).toBe(
      null,
    )
  })

  it("is found with netstat and tasklist on Windows", () => {
    const { os } = fakeWindows((file) =>
      file === "netstat"
        ? {
            status: 0,
            output: [
              "  Proto  Local Address          Foreign Address        State           PID",
              "  TCP    127.0.0.1:78780        0.0.0.0:0              LISTENING       11",
              "  TCP    127.0.0.1:7878         127.0.0.1:50000        ESTABLISHED     12",
              "  TCP    127.0.0.1:7878         0.0.0.0:0              LISTENING       4242",
            ].join("\r\n"),
          }
        : { status: 0, output: '"Loadpath.exe","4242","Console","1","120,000 K"\r\n' },
    )
    expect(os.listeningProcess(7878)).toEqual({ pid: 4242, command: "Loadpath.exe" })
  })
})

const linuxStatus = (rss: number, swap: number) =>
  `Name:\tpython3\nVmPeak:\t 9999 kB\nVmRSS:\t ${rss} kB\nVmSwap:\t ${swap} kB\n`

describe("a tool's memory footprint", () => {
  it("is macOS's phys_footprint summed over the process group, swapped and compressed pages included", () => {
    const probe = osFor("darwin").footprintProbe(4242)
    expect([probe.file, ...probe.args].join(" ")).toContain("footprint -f bytes --noCategories")
    expect(probe.args).toContain("4242")
    const output = [
      "python3.12 [4243]: 64-bit    Footprint: 2000000 B (16384 bytes per page)",
      "Auxiliary data:",
      "    phys_footprint: 2000000 B",
      "    phys_footprint_peak: 9000000 B",
      "sh [4242]: 64-bit    Footprint: 1000 B (16384 bytes per page)",
      "    phys_footprint: 1000 B",
      "Summary Footprint: 2001000 B",
    ].join("\n")
    expect(probe.parse(output)).toBe(2_001_000)
    expect(probe.parse("footprint: Unable to find any processes")).toBe(null)
  })

  it("is resident plus swapped memory over the process group on Linux", () => {
    const probe = osFor("linux").footprintProbe(4242)
    expect(probe.args).toContain("4242")
    expect(probe.parse(linuxStatus(1000, 24) + linuxStatus(10, 0))).toBe(1034 * 1024)
    expect(probe.parse("")).toBe(null)
  })

  it("is the private bytes of the process on Windows", () => {
    const probe = osFor("win32").footprintProbe(4242)
    expect(probe.args.join(" ")).toContain("4242")
    expect(probe.parse("123456789\r\n")).toBe(123_456_789)
    expect(probe.parse("")).toBe(null)
  })

  it("is measured on this machine for a process group the probe did not start", () => {
    const os = currentOs()
    if (os.windows) return
    const child = spawn("/bin/sh", ["-c", "sleep 5"], { detached: true, stdio: "ignore" })
    try {
      const pid = child.pid ?? 0
      const probe = os.footprintProbe(pid)
      const output = spawnSync(probe.file, [...probe.args], { encoding: "utf8" }).stdout
      expect(probe.parse(output)).toBeGreaterThan(100_000)
    } finally {
      os.killTree(child.pid ?? 0)
    }
  })
})

describe("available memory", () => {
  it("is macOS's memory-status level (memory_pressure's free percentage) of physical memory", () => {
    const os = osFor("darwin", {
      totalmem: () => 24e9,
      run: (file, args) =>
        file === "sysctl" && args.join(" ") === "-n kern.memorystatus_level"
          ? { status: 0, output: "57\n" }
          : { status: 1, output: "" },
    })
    expect(os.availableMemory()).toBeCloseTo(0.57 * 24e9, 0)
  })

  it("is MemAvailable on Linux", () => {
    const os = osFor("linux", {
      run: () => ({
        status: 0,
        output: "MemTotal: 100 kB\nMemFree: 10 kB\nMemAvailable:   2048 kB\n",
      }),
    })
    expect(os.availableMemory()).toBe(2048 * 1024)
  })

  it("is the free physical memory Windows reports", () => {
    expect(osFor("win32", { freemem: () => 5e9 }).availableMemory()).toBe(5e9)
  })

  it("is unknown when the OS will not say", () => {
    expect(osFor("darwin", { run: () => ({ status: 1, output: "" }) }).availableMemory()).toBe(null)
  })
})
