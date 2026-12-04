import type { Author, SessionEvent } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { itemText } from "../src/components/activity/ActivityDock"
import { authorOf } from "../src/lib/activity"
import { attachClient, useSession } from "../src/state/session-store"

/*
 * Dry run 3: an agent's report.show swapped the page with no sign of who did it. It is an agent
 * view change like any other: the activity area says "Claude opened the report", with its badge.
 */

const claude: Author = { kind: "agent", name: "Claude" }

describe("an agent opening the report", () => {
  it("is said in the activity area, by the agent", () => {
    const mock = new MockSessionClient({ agentLatencyMs: 0 })
    const listeners: ((e: SessionEvent) => void)[] = []
    const client = Object.assign(Object.create(mock) as MockSessionClient, {
      subscribe: (f: (e: SessionEvent) => void) => {
        listeners.push(f)
        return () => {}
      },
    })
    attachClient(client)
    for (const send of listeners)
      send({ type: "report.show", author: claude, path: "/demo/report.html", format: "html" })
    const [item] = useSession.getState().activity
    expect(item && itemText(item)).toBe("Claude opened the report")
    expect(item && authorOf(item)).toEqual(claude)
    mock.close()
  })
})
