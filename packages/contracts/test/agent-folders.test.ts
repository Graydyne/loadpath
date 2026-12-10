import { describe, expect, it } from "vitest"
import { DEFAULT_AGENT_FOLDERS, agentFoldersLine, tildePath } from "../src/agent-folders"

describe("the agent folders line", () => {
  const home = "/Users/maya"

  it("says the default: any file read, writes in the study folder", () => {
    expect(agentFoldersLine(DEFAULT_AGENT_FOLDERS)).toBe(
      "Agents may read any file and write only in the study folder.",
    )
  })

  it("names allowed folders under the home folder with ~", () => {
    expect(
      agentFoldersLine({ read: null, write: ["/Users/maya/Shared"], studyFolder: true, home }),
    ).toBe("Agents may read any file and write only in the study folder and ~/Shared.")
  })

  it("says a company's limits", () => {
    expect(
      agentFoldersLine({
        read: ["/Users/maya/Parts", "/Users/maya/Studies", "/Volumes/CAD"],
        write: ["/Users/maya/Studies"],
        studyFolder: false,
        home,
      }),
    ).toBe(
      "Agents may read only in ~/Parts, ~/Studies and /Volumes/CAD and write only in ~/Studies.",
    )
    expect(agentFoldersLine({ read: [], write: [], studyFolder: false, home })).toBe(
      "Agents may read no files and write no files.",
    )
  })

  it("writes ~ only for the home folder itself or inside it", () => {
    expect(tildePath("/Users/maya", home)).toBe("~")
    expect(tildePath("/Users/mayan/x", home)).toBe("/Users/mayan/x")
    expect(tildePath("C:\\Users\\maya\\Studies", "C:\\Users\\maya")).toBe("~\\Studies")
    expect(tildePath("/Users/maya/x", null)).toBe("/Users/maya/x")
  })
})
