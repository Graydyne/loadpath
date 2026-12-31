import { describe, expect, it } from "vitest"
import { absolutePaths, personWords } from "../src"
import { notForPerson } from "./person-text"

describe("finding absolute paths in text a person reads", () => {
  it("finds macOS, Linux and Windows paths", () => {
    expect(
      absolutePaths(
        'Saved in /private/tmp/claude-501/x/studies. Read "/Users/maya/Work/a.json" and C:\\Work\\b.step.',
      ),
    ).toEqual(["/private/tmp/claude-501/x/studies", "/Users/maya/Work/a.json", "C:\\Work\\b.step"])
  })

  it("leaves units, URLs, fractions and file names alone", () => {
    expect(
      absolutePaths(
        "E in N/mm^2, density 2.7 g/cm^3, see https://loadpath.dev/docs/a, 1/2 of it, in loadpath.standards.json and/or bracket.loadpath.json.",
      ),
    ).toEqual([])
  })
})

describe("another program's words, for a person", () => {
  it.each([
    [
      "EACCES: permission denied, open '/Users/maya/Library/Application Support/Loadpath/a.json'",
      "permission denied",
    ],
    [
      "Could not open the socket /private/tmp/user data/ipc/63903.sock: listen EINVAL: invalid argument /private/tmp/user data/ipc/63903.sock.",
      "Could not open the socket 63903.sock: invalid argument 63903.sock.",
    ],
    ["/Users/maya/.gemini/settings.json is not valid JSON", "settings.json is not valid JSON"],
    [
      "Could not write /Users/maya/My Parts/b.json (ENOSPC: no space left on device, write).",
      "Could not write b.json (no space left on device).",
    ],
    ["C:\\Users\\maya\\b.step is in use", "b.step is in use"],
  ])("%s", (raw, words) => {
    expect(notForPerson(raw)).not.toEqual([])
    expect(personWords(raw)).toBe(words)
    expect(notForPerson(words)).toEqual([])
  })

  it.each([
    [
      'Change its target with item.update, or remove it with {"cmd":"item.remove","id":"load-1"}. Check the unit too.',
      "Check the unit too.",
    ],
    ['Assign one with {"cmd":"material.assign","material":"al-6061-t6"}.', ""],
    [
      'Invalid item.update command: field "patch.value": Use a unit of force, e.g. "500 N".',
      'Use a unit of force, e.g. "500 N".',
    ],
    ["1 hot spot was not checked; check it with mesh.refine on that face.", ""],
  ])("drops what tells an agent which command to send: %s", (raw, words) => {
    expect(notForPerson(raw)).not.toEqual([])
    expect(personWords(raw)).toBe(words)
    expect(notForPerson(words)).toEqual([])
  })

  it("keeps names that only look like commands", () => {
    const text = "Put it on face.top of bracket.step. Saved study.loadpath.json."
    expect(personWords(text)).toBe(text)
  })

  it("leaves plain sentences as they are", () => {
    const text =
      "Yield is 276 MPa at 2.7 g/cm^3, and/or see https://loadpath.dev/docs/a. ERROR: no."
    expect(personWords(text)).toBe(text)
  })
})
