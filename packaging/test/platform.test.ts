import { describe, expect, it } from "vitest"
import { builderAppDir, installerTarget } from "../src/platform.ts"

// dist.ts builds one platform per run. On a Mac the arch flag picks which one, so the staged
// tools, the notices and the arch electron-builder packages always agree: `--x64` on an
// Apple-silicon Mac once built the arm64 tools into an app for both arches.

describe("the installer a build makes", () => {
  it("is this machine's when no arch is named", () => {
    expect(installerTarget("osx-arm64", [])).toEqual({ platform: "osx-arm64", rest: [] })
    expect(installerTarget("linux-64", ["-c.x=1"])).toEqual({
      platform: "linux-64",
      rest: ["-c.x=1"],
    })
  })

  it("is the other Mac arch when its flag is given, which leaves the builder arguments", () => {
    expect(installerTarget("osx-arm64", ["--x64", "-c.a=b"])).toEqual({
      platform: "osx-64",
      rest: ["-c.a=b"],
    })
    expect(installerTarget("osx-64", ["--arm64"])).toEqual({ platform: "osx-arm64", rest: [] })
    expect(installerTarget("osx-arm64", ["--arm64"])).toEqual({ platform: "osx-arm64", rest: [] })
  })

  it("refuses two arches at once, a universal app, or another OS's arch", () => {
    expect(() => installerTarget("osx-arm64", ["--x64", "--arm64"])).toThrow(/one arch/)
    expect(() => installerTarget("osx-arm64", ["--universal"])).toThrow(/universal/)
    expect(() => installerTarget("win-64", ["--arm64"])).toThrow(/win-64/)
    expect(() => installerTarget("linux-64", ["--ia32"])).toThrow(/linux-64/)
  })

  it("is unpacked where electron-builder puts that arch (x64 has no suffix on macOS)", () => {
    expect(builderAppDir("osx-arm64")).toBe("mac-arm64")
    expect(builderAppDir("osx-64")).toBe("mac")
    expect(builderAppDir("win-64")).toBe("win-unpacked")
    expect(builderAppDir("linux-64")).toBe("linux-unpacked")
  })
})
