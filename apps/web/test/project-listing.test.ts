import type { ProjectsView } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { type Listing, projectListing } from "../src/lib/project-listing"

/*
 * The lobby asks for the projects again on every pause in typing, every tab change and every few
 * seconds, so several answers can be on their way at once, and they come back in any order.
 */

const named = (folder: string): ProjectsView => ({ folder, projects: [] })

const setup = () => {
  const asked: { query: string; answer: (l: ProjectsView | "none" | null) => void }[] = []
  const shown: Listing[] = []
  const list = projectListing(
    (query) => new Promise((answer) => asked.push({ query, answer })),
    (listing) => shown.push(listing),
  )
  return { asked, shown, list }
}

describe("the projects the lobby lists", () => {
  it("are the search's in the box, whichever answer comes last", async () => {
    const t = setup()
    const first = t.list("b")
    const second = t.list("bracket")
    t.asked[1]?.answer(named("bracket"))
    await second
    t.asked[0]?.answer(named("b"))
    await first
    expect(t.shown).toEqual([{ kind: "listed", query: "bracket", view: named("bracket") }])
  })

  it("never go back to an older answer to the same search", async () => {
    const t = setup()
    const first = t.list("")
    const second = t.list("")
    t.asked[1]?.answer(named("after"))
    t.asked[0]?.answer(named("before"))
    await Promise.all([first, second])
    expect(t.shown.at(-1)).toMatchObject({ view: named("after") })
    expect(t.shown).toHaveLength(1)
  })

  it("keep arriving when each answer takes longer than the wait between questions", async () => {
    const t = setup()
    const first = t.list("")
    void t.list("")
    t.asked[0]?.answer(named("slow"))
    await first
    expect(t.shown).toHaveLength(1)
  })

  it("stay as they were when a question gets no answer", async () => {
    const t = setup()
    const lost = t.list("")
    t.asked[0]?.answer(null)
    await lost
    expect(t.shown).toEqual([])
    const none = t.list("")
    t.asked[1]?.answer("none")
    await none
    expect(t.shown).toEqual([{ kind: "none" }])
  })
})
