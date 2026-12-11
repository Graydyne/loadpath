import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient } from "../src/client/session-client"
import { WsSessionClient } from "../src/client/ws-client"
import { commandContext } from "../src/components/shell/command-context"
import { canRun, commandById, isOffered } from "../src/lib/commands"
import { VerdictCard } from "../src/components/verdict/VerdictCard"
import { SPOTS, singularityWarn, snapshotFixture, summaryFixture } from "../src/gallery/fixtures"
import { attachClient, useSession } from "../src/state/session-store"
import { useUi } from "../src/state/ui-store"

/** The spot's "Add a fillet" button (the advice text also says "Add a fillet of…"). */
const FILLET_BUTTON = />Add a fillet<\/button>/

/** A solved study with a singular sharp corner, whose advice is a fillet. */
const snap = snapshotFixture({
  results: summaryFixture({
    vonMises: 54.31,
    displacement: 0.0886,
    criteria: { targetSafetyFactor: 2, maxDisplacement: null, noSeparation: null },
    singularities: SPOTS.slice(0, 1),
    checks: [singularityWarn(SPOTS.slice(0, 1))],
  }),
})

/**
 * The verdict card's markup, details and spots open, as the session wired to `client` shows it.
 * A server render reads each store's initial state, so that is set to the current state first.
 */
function verdictWith(client: SessionClient): string {
  attachClient(client)
  useSession.setState({ snapshot: snap })
  useUi.setState({ verdictOpen: true })
  Object.assign(useSession.getInitialState(), useSession.getState())
  Object.assign(useUi.getInitialState(), useUi.getState())
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(VerdictCard, { snap, spotsOpen: true })),
  )
}

afterEach(() => attachClient(new MockSessionClient()))

// "Add a fillet" re-imports solidcraft://active?fillet=2, which only the in-browser sample can do:
// the real server has no SolidCraft link, so on it the action did nothing.
describe("Add a fillet", () => {
  it("is not offered by a client that cannot change the part", () => {
    expect(verdictWith(new WsSessionClient({ url: "ws://127.0.0.1:9/" }))).not.toMatch(
      FILLET_BUTTON,
    )
  })

  it("is offered by the sample session, which can", () => {
    expect(verdictWith(new MockSessionClient())).toMatch(FILLET_BUTTON)
  })
})

// "Link SolidCraft" imports solidcraft://active, which the real server has no link to read: it
// could only fail. A client offers it once its session can follow a live SolidCraft part.
describe("Link SolidCraft", () => {
  it("is not offered by a client that has no SolidCraft link", () => {
    attachClient(new WsSessionClient({ url: "ws://127.0.0.1:9/" }))
    const ctx = commandContext()
    const link = commandById("geometry.solidcraft")
    expect(isOffered(link, ctx)).toBe(false)
    expect(canRun(link, ctx)).toBe(false)
  })
})
