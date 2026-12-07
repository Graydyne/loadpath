import { describe, expect, it } from "vitest"
import { formatIssueDraft } from "../src/index.ts"

const draft = {
  title: "Meshing fails",
  body: "## What happened\n\nMeshing fails",
  url: "https://github.com/Graydyne/loadpath/issues/new?title=Meshing+fails&body=x",
  file: null,
  attach: [],
}

describe("formatIssueDraft", () => {
  it("says nothing was sent and gives the link to file it", () => {
    expect(formatIssueDraft(draft)).toBe(
      [
        "Drafted an issue for you to file; nothing was sent.",
        `Open this link, read the draft and press Submit: ${draft.url}`,
      ].join("\n"),
    )
  })

  it("says where a long draft went and what to attach by hand", () => {
    const text = formatIssueDraft({
      ...draft,
      file: "/study/loadpath-issue.md",
      attach: ["/study/bracket.step"],
    })
    expect(text).toContain(
      "The draft is too long for a link, so it is in /study/loadpath-issue.md: paste it into the issue.",
    )
    expect(text).toContain("Attach by hand: /study/bracket.step")
  })
})
