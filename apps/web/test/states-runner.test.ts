import { describe, expect, it } from "vitest"
import { runJobs, type Outcome } from "../scripts/states/run-jobs.ts"
import { createTab, type CdpSocket, type Tab } from "../scripts/states/tab.ts"

// A Chrome stand-in whose tabs stop answering after a set number of navigations, the way the
// renderer of one tab driven through a few hundred gallery pages runs out of memory and dies.
function fakeBrowser({
  diesAt,
  crash = true,
}: {
  diesAt: (url: string, n: number) => boolean
  crash?: boolean
}) {
  const opened: { closed: boolean }[] = []
  let navigations = 0
  const openTab = async (): Promise<Tab> => {
    const state = { closed: false, dead: false }
    opened.push(state)
    const tab: Tab = {
      get gone() {
        return state.dead && crash ? "Render process gone." : null
      },
      send: async <T>(method: string, params: object = {}) => {
        // A dead renderer never answers: the real runner waits out its timeout on every call.
        if (state.dead) throw new Error(`${method} timed out after 30 s`)
        if (method === "Page.navigate") {
          const url = (params as { url: string }).url
          if (diesAt(url, ++navigations)) {
            state.dead = true
            throw new Error(`${method} timed out after 30 s`)
          }
        }
        return {} as T
      },
      onEvent: () => () => {},
      close: async () => {
        state.closed = true
      },
    }
    return tab
  }
  return { openTab, opened }
}

async function run(jobs: string[], browser: ReturnType<typeof fakeBrowser>, recycleEvery = 100) {
  const outcomes: [string, Outcome<string>][] = []
  await runJobs(jobs, {
    openTab: browser.openTab,
    visit: async (tab, url) => {
      await tab.send("Emulation.setEmulatedMedia", { media: "" })
      await tab.send("Page.navigate", { url })
      return url
    },
    recycleEvery,
    onOutcome: (job, outcome) => outcomes.push([job, outcome]),
  })
  return outcomes
}

const jobs = Array.from({ length: 8 }, (_, i) => `entry-${i}`)

describe("states runner", () => {
  it("retries the entry whose renderer crashed in a fresh tab and carries on", async () => {
    const browser = fakeBrowser({ diesAt: (_, n) => n === 4 })
    const outcomes = await run(jobs, browser)
    expect(outcomes.map(([job, o]) => [job, o.ok])).toEqual(jobs.map((j) => [j, true]))
    expect(browser.opened).toHaveLength(2)
    expect(browser.opened.every((t) => t.closed)).toBe(true)
  })

  it("recovers from a tab that hangs without reporting a crash", async () => {
    const browser = fakeBrowser({ diesAt: (_, n) => n === 3, crash: false })
    const outcomes = await run(jobs, browser)
    expect(outcomes.every(([, o]) => o.ok)).toBe(true)
  })

  it("reports an entry that kills every tab once, then renders the rest", async () => {
    const browser = fakeBrowser({ diesAt: (url) => url === "entry-2" })
    const outcomes = await run(jobs, browser)
    expect(outcomes.filter(([, o]) => !o.ok).map(([job]) => job)).toEqual(["entry-2"])
    expect(outcomes).toHaveLength(jobs.length)
    expect(browser.opened).toHaveLength(3)
  })

  it("starts a fresh tab every few entries so one renderer never piles up hundreds of pages", async () => {
    const browser = fakeBrowser({ diesAt: () => false })
    await run(jobs, browser, 3)
    expect(browser.opened).toHaveLength(3)
    expect(browser.opened.every((t) => t.closed)).toBe(true)
  })

  it("reports a job that fails in a healthy tab once, without retrying it", async () => {
    const browser = fakeBrowser({ diesAt: () => false })
    let visits = 0
    const outcomes: Outcome<string>[] = []
    await runJobs(["broken"], {
      openTab: browser.openTab,
      visit: async () => {
        visits += 1
        throw new Error("no gallery frame after 15 s")
      },
      recycleEvery: 100,
      onOutcome: (_, o) => outcomes.push(o),
    })
    expect(outcomes).toEqual([{ ok: false, error: "no gallery frame after 15 s" }])
    expect(visits).toBe(1)
  })
})

function fakeSocket() {
  const on: { message: ((m: { data: unknown }) => void)[]; close: (() => void)[] } = {
    message: [],
    close: [],
  }
  const sent: { id: number; method: string }[] = []
  const socket: CdpSocket = {
    send: (data) => sent.push(JSON.parse(data) as { id: number; method: string }),
    addEventListener: ((type: "message" | "close", l: never) =>
      on[type].push(l)) as CdpSocket["addEventListener"],
    close: () => {},
  }
  const emit = (msg: object) => on.message.forEach((l) => l({ data: JSON.stringify(msg) }))
  return { socket, sent, emit, drop: () => on.close.forEach((l) => l()) }
}

describe("states tab", () => {
  it("fails pending and later calls at once when the renderer goes, instead of timing out", async () => {
    const s = fakeSocket()
    const tab = createTab(s.socket)
    const pending = tab.send("Runtime.evaluate", { expression: "1" }, 60_000)
    s.emit({ method: "Inspector.detached", params: { reason: "Render process gone." } })
    await expect(pending).rejects.toThrow("Render process gone.")
    await expect(tab.send("Page.navigate", {}, 60_000)).rejects.toThrow("Render process gone.")
    expect(tab.gone).toBe("Render process gone.")
  })

  it("treats a closed socket as a gone tab", async () => {
    const s = fakeSocket()
    const tab = createTab(s.socket)
    const pending = tab.send("Page.enable", {}, 60_000)
    s.drop()
    await expect(pending).rejects.toThrow(/gone/)
  })

  it("answers a call with its result and rejects a protocol error", async () => {
    const s = fakeSocket()
    const tab = createTab(s.socket)
    const a = tab.send("Runtime.evaluate")
    const b = tab.send("Nope.nope")
    s.emit({ id: s.sent[0]?.id, result: { result: { value: 2 } } })
    s.emit({ id: s.sent[1]?.id, error: { message: "'Nope.nope' wasn't found" } })
    await expect(a).resolves.toEqual({ result: { value: 2 } })
    await expect(b).rejects.toThrow("wasn't found")
  })
})
