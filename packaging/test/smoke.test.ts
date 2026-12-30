import { describe, expect, it } from "vitest"
import { cliFor, emulatedX64, near, processesIn, winePath } from "../src/smoke.ts"

// smoke.ts drives an installed app through its own command: here, under Wine, or on Windows.
// What it hands the app and how it finds the app's tool processes must hold for every path a
// person can have, spaces and accents included.

describe("the app's command, wherever it runs", () => {
  const version = { command: "--version" } as const

  it("runs the command itself on macOS and Linux", () => {
    const cli = cliFor("/opt/Loadpath/resources/cli/loadpath", "posix")
    expect(cli.line(version)).toEqual({
      file: "/opt/Loadpath/resources/cli/loadpath",
      args: ["--version"],
    })
    expect(cli.path("/tmp/Pièce José/a b.json")).toBe("/tmp/Pièce José/a b.json")
  })

  it("runs a Windows batch file through cmd, with Windows paths under Wine", () => {
    const wine = cliFor(
      "/w/drive_c/users/root/Programs/loadpath/resources/cli/loadpath.cmd",
      "wine",
    )
    expect(wine.line(version)).toEqual({
      file: "wine",
      args: [
        "cmd",
        "/d",
        "/c",
        "Z:\\w\\drive_c\\users\\root\\Programs\\loadpath\\resources\\cli\\loadpath.cmd",
        "--version",
      ],
    })
    expect(wine.path("/tmp/Loadpath smoke/Pièce José/rapport été.html")).toBe(
      "Z:\\tmp\\Loadpath smoke\\Pièce José\\rapport été.html",
    )
    expect(winePath("/")).toBe("Z:\\")
    const windows = cliFor(
      "C:\\Users\\José Ñ\\AppData\\Local\\Programs\\loadpath\\resources\\cli\\loadpath.cmd",
      "windows",
    )
    expect(windows.line(version)).toEqual({
      file: "cmd",
      args: [
        "/d",
        "/c",
        "C:\\Users\\José Ñ\\AppData\\Local\\Programs\\loadpath\\resources\\cli\\loadpath.cmd",
        "--version",
      ],
    })
  })
})

describe("finding the app's tool processes", () => {
  it("matches the tools folder in any listing, Windows' case and line endings included", () => {
    const listing = [
      "  101 /opt/Loadpath/resources/tools/bin/ccx -i job",
      "  102 node smoke.ts",
      "  103 C:\\users\\root\\AppData\\Local\\Programs\\loadpath\\Resources\\Tools\\Library\\bin\\ccx.exe -i job\r",
      "  104 /usr/bin/python3 other.py",
    ].join("\n")
    expect(processesIn(listing, "/opt/Loadpath/resources/tools").map((p) => p.pid)).toEqual([101])
    expect(processesIn(listing, "\\resources\\tools\\").map((p) => p.pid)).toEqual([103])
  })

  // Under QEMU on Apple silicon /proc/cpuinfo is the host's ARM one; a real x86-64 has "flags".
  it("tells emulated x86-64 from a real one by its cpuinfo", () => {
    expect(emulatedX64("processor\t: 0\nBogoMIPS\t: 48.00\nCPU implementer\t: 0x61\n")).toBe(true)
    expect(
      emulatedX64("processor\t: 0\nvendor_id\t: GenuineIntel\nflags\t\t: fpu vme sse2 avx2\n"),
    ).toBe(false)
  })

  it("compares a result with its pin within the tolerance, never a missing one", () => {
    expect(near(4.4434, 4.4434, 0.01)).toBe(true)
    expect(near(4.49, 4.4434, 0.01)).toBe(false)
    expect(near(undefined, 4.4434, 0.01)).toBe(false)
    expect(near(Number.NaN, 4.4434, 0.01)).toBe(false)
  })
})
