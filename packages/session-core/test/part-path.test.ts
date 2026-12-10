import { posix, win32 } from "node:path"
import { describe, expect, it } from "vitest"
import { partPathForFile, partPathFromFile } from "../src/part-path.ts"

// A study file names its part relative to itself. Saved on Windows, that name once had
// backslashes, which macOS and Linux read as part of a file name: the study opened without its
// part. Every OS now writes "/" and reads either.

describe("the part a study file names", () => {
  it("is written relative to the file, with / between folders, on Windows too", () => {
    expect(
      partPathForFile(
        win32,
        "C:\\Users\\José Ñ\\Documents\\Loadpath\\bracket.loadpath.json",
        "C:\\Users\\José Ñ\\Documents\\Loadpath\\Pièces jointes\\l-bracket.step",
      ),
    ).toBe("Pièces jointes/l-bracket.step")
    expect(
      partPathForFile(win32, "C:\\work\\studies\\a.loadpath.json", "C:\\work\\parts\\b.step"),
    ).toBe("../parts/b.step")
    expect(partPathForFile(posix, "/w/studies/a.loadpath.json", "/w/parts/b c.step")).toBe(
      "../parts/b c.step",
    )
  })

  it("stays absolute when the part is on another drive", () => {
    expect(partPathForFile(win32, "C:\\studies\\a.loadpath.json", "D:\\parts\\b.step")).toBe(
      "D:\\parts\\b.step",
    )
  })

  it("is found on macOS and Linux when it was written on Windows, and back", () => {
    expect(
      partPathFromFile(posix, "/Users/maya/Loadpath/a.loadpath.json", "Pièces jointes\\b.step"),
    ).toBe("/Users/maya/Loadpath/Pièces jointes/b.step")
    expect(partPathFromFile(posix, "/w/studies/a.loadpath.json", "..\\parts\\b.step")).toBe(
      "/w/parts/b.step",
    )
    expect(partPathFromFile(win32, "C:\\w\\studies\\a.loadpath.json", "../parts/b.step")).toBe(
      "C:\\w\\parts\\b.step",
    )
  })
})
