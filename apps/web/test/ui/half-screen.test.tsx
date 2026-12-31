import { describe, expect, it, onTestFinished } from "vitest"
import { page, userEvent } from "vitest/browser"
import { render } from "vitest-browser-react"
import {
  type Author,
  type CommandJson,
  type JobKind,
  progressOf,
  RUN_STAGES,
  type RunStage,
  type StudySnapshot,
  type TabId,
  type TabView,
} from "@loadpath/contracts"
import { MIN_WINDOW } from "@loadpath/contracts/desktop"
import { UNTRUSTED_HEADLINE } from "@loadpath/study"
import { SERVER_CAPABILITIES } from "../../src/client/ws-client"
import { Workspace } from "../../src/components/shell/Workspace"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { fakeBridge, TrafficLights } from "../../src/gallery/areas/chrome"
import { checkDesignRules } from "../../src/gallery/design-rules"
import { mockStudy } from "../../src/gallery/seed"
import { FOCUS_MS } from "../../src/lib/camera-focus"
import { BESIDE_MIN_WIDTH, isCompact } from "../../src/lib/panels"
import { refresh, useSession } from "../../src/state/session-store"
import { useDesktop } from "../../src/state/desktop-store"
import { useTabs } from "../../src/state/tabs-store"
import { useUi } from "../../src/state/ui-store"

/*
 * Loadpath on half a laptop screen beside a terminal: the smallest window the desktop app allows,
 * and half of a 13- and a 16-inch MacBook's screen. A person must be able to judge an agent's
 * proposal there: read it, see where on the part it acts, and answer it.
 */

const SIZES = [
  [MIN_WINDOW.width, MIN_WINDOW.height],
  [735, 600],
  [735, 850],
  [865, 850],
] as const

const CLAUDE: Author = { kind: "agent", name: "Claude" }
const FRESH = useUi.getState()
const LAYOUT_RULES = new Set(["panels-fit", "overlays-apart", "text-off-panels", "text-in-its-box"])

const IMPORT: CommandJson = { cmd: "geometry.import", path: "l-bracket.step" }
const force = (target: string, value: string, direction: "+X" | "+Y" | "-Z") =>
  ({
    cmd: "load.add",
    kind: "force",
    target,
    value,
    direction,
  }) as const
type ProposedCommands = Extract<CommandJson, { cmd: "study.apply" }>["commands"]
const SHORT: ProposedCommands = [force("hole3", "120 N", "+X")]
const LONG: ProposedCommands = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  force("hole3", "500 N", "-Z"),
  force("hole3", "120 N", "+X"),
  force("hole3", "80 N", "+Y"),
  force("hole2", "35 N", "-Z"),
  { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
  { cmd: "mesh.set", size: "2 mm" },
]

type Results = NonNullable<StudySnapshot["results"]>
/** The run's results had its convergence check failed for `reason`. */
const untrusted = (results: Results, reason: string): Results => ({
  ...results,
  summary: {
    ...results.summary,
    verdict: {
      ...results.summary.verdict,
      outcome: "unchecked",
      pass: null,
      headline: UNTRUSTED_HEADLINE,
      detail: reason,
    },
    quality: {
      ...results.summary.quality,
      badge: "red",
      checks: [
        ...results.summary.quality.checks.filter((c) => c.id !== "convergence"),
        { id: "convergence", status: "fail", message: reason },
      ],
    },
  },
})

const THEMES = ["dark", "light"] as const
type Theme = (typeof THEMES)[number]

async function mountAt(
  [width, height]: readonly [number, number],
  study: Parameters<typeof mockStudy>[0],
  { mac = false, theme = "dark" }: { readonly mac?: boolean; readonly theme?: Theme } = {},
) {
  await page.viewport(width, height)
  localStorage.clear()
  useUi.setState(FRESH, true)
  // On the page itself, as main.tsx sets it: what is drawn in a portal follows it too.
  const root = document.documentElement.dataset
  const before = root.theme ?? "dark"
  onTestFinished(() => void (root.theme = before))
  root.theme = theme
  useUi.setState({ theme })
  const client = await mockStudy(study)
  onTestFinished(() => client.close())
  await render(
    <TooltipProvider>
      <div data-theme={theme}>
        <Workspace />
        {mac ? <TrafficLights /> : null}
      </div>
    </TooltipProvider>,
  )
  return client
}

/** Propose as an agent; the proposal is on screen when this settles. */
async function propose(
  client: Awaited<ReturnType<typeof mockStudy>>,
  commands: ProposedCommands,
  by: Author = CLAUDE,
) {
  const r = await client.execute({ cmd: "study.apply", commands, propose: true }, by)
  expect(r.ok).toBe(true)
  await refresh()
  await expect.element(page.getByRole("complementary", { name: "Proposal" })).toBeVisible()
}

const layoutViolations = () =>
  checkDesignRules(document.body)
    .filter((v) => LAYOUT_RULES.has(v.rule))
    .map((v) => `${v.rule}: ${v.where} ${v.message}`)

/** Whether a click near any edge of the button lands on it: on screen and under nothing. */
const pressable = (el: Element) => {
  const r = el.getBoundingClientRect()
  const middle = { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }
  return [
    [r.left + 3, middle.y],
    [r.right - 3, middle.y],
    [middle.x, r.top + 3],
    [middle.x, r.bottom - 3],
  ].every(([x = 0, y = 0]) => {
    const hit = document.elementFromPoint(x, y)
    return hit !== null && el.contains(hit)
  })
}

/** Every open or close under way has finished. */
const settled = () =>
  new Promise((ok) => setTimeout(ok, 50)).then(() =>
    Promise.all(
      document
        .getAnimations()
        .flatMap((a) =>
          a.effect?.getComputedTiming().iterations === Infinity
            ? []
            : [a.finished.catch(() => null)],
        ),
    ),
  )

const button = (name: string) => page.getByRole("button", { name, exact: true })

/**
 * The load arrows (magenta, however faint) on the bare canvas, outside every panel: how many
 * sampled pixels, and how far right their middle is.
 */
async function loadArrows(): Promise<{ readonly count: number; readonly x: number }> {
  const base64 = await page.screenshot({ save: false })
  const image = new Image()
  image.src = `data:image/png;base64,${base64}`
  await image.decode()
  const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")
  if (ctx === null) throw new Error("no 2d canvas")
  ctx.drawImage(image, 0, 0)
  const px = ctx.getImageData(0, 0, image.width, image.height).data
  const k = image.width / window.innerWidth
  let count = 0
  let sum = 0
  for (let y = 0; y < window.innerHeight; y += 2)
    for (let x = 0; x < window.innerWidth; x += 2) {
      const i = (Math.round(y * k) * image.width + Math.round(x * k)) * 4
      const [r = 0, g = 0, b = 0] = [px[i], px[i + 1], px[i + 2]]
      // Asked last, of the few magenta pixels: of every pixel it took seconds on a slow machine.
      if (r - g > 25 && b - g > 25 && document.elementFromPoint(x, y)?.tagName === "CANVAS") {
        count += 1
        sum += x
      }
    }
  return { count, x: count === 0 ? 0 : sum / count }
}

describe("the smallest window", () => {
  it("still has room for the right dock beside the tree, on a compact canvas", () => {
    expect(MIN_WINDOW.width).toBeGreaterThanOrEqual(BESIDE_MIN_WIDTH)
    expect(isCompact(MIN_WINDOW.width)).toBe(true)
  })
})

describe.each(SIZES)("a %i x %i window", (...size) => {
  it("shows a proposal, where it acts on the part, and its answers", async () => {
    const client = await mountAt(size, { run: true })
    await propose(client, SHORT)
    expect(pressable(button("Accept").element())).toBe(true)
    expect(pressable(button("Reject").element())).toBe(true)
    await expect.poll(() => layoutViolations()).toEqual([])
    // Both the arrows there and the proposed ones act on the hole in the base.
    await expect.poll(async () => (await loadArrows()).count, { timeout: 5000 }).toBeGreaterThan(40)
  })

  it("keeps Accept and Reject in place while a long proposal scrolls", async () => {
    const client = await mountAt(size, { commands: [IMPORT] })
    await propose(client, LONG)
    const accept = button("Accept").element()
    const before = accept.getBoundingClientRect()
    const last = page.getByText(/mesh size/)
    last.element().scrollIntoView({ block: "end" })
    await expect.element(last).toBeInViewport()
    expect(accept.getBoundingClientRect().top).toBe(before.top)
    expect(pressable(accept)).toBe(true)
    expect(pressable(button("Reject").element())).toBe(true)
  })

  it("starts with the study tree folded, one press from open", async () => {
    await mountAt(size, { run: true })
    await expect.element(page.getByRole("treeitem").first()).not.toBeInTheDocument()
    await button("Show study tree").click()
    await expect.element(page.getByRole("treeitem").first()).toBeVisible()
    await expect.poll(() => layoutViolations()).toEqual([])
  })

  it("keeps the verdict uncovered when the next run fails", async () => {
    const message = "The mesher ran out of memory."
    await mountAt(size, {
      run: true,
      patch: (s) =>
        s.results === null
          ? s
          : {
              ...s,
              results: { ...s.results, stale: true, staleReason: `Last run failed: ${message}` },
            },
    })
    useSession.setState({
      run: {
        state: "failed",
        error: { code: "MeshingFailed", message, fix: "Use a coarser mesh.", retry: "never" },
      },
    })
    const verdict = page.getByRole("complementary", { name: "Verdict" })
    await expect.element(verdict.getByText(`Last run failed: ${message}`)).toBeVisible()
    await expect.element(button("Run refused")).toBeVisible()
    await settled()
    expect(pressable(verdict.getByRole("heading").first().element())).toBe(true)
    // What to do about it is one press away.
    await button("Run refused").click()
    await expect.element(page.getByText("Use a coarser mesh.")).toBeVisible()
  })
})

describe.each(SIZES)("a run in a %i x %i window", (...size) => {
  const RUNNING: ReadonlyArray<readonly [JobKind, RunStage | null, number]> = [
    ...RUN_STAGES.map((stage) => ["run", stage, 1] as const),
    ["converge", "checking-singularities", 1],
    ["sweep", null, 0],
  ]
  it.each(RUNNING)("shows %s %s whole, clear of Stop", async (kind, stage, fraction) => {
    await mountAt(size, { run: true })
    const snap = useSession.getState().snapshot
    if (snap === null) throw new Error("no study")
    const progress = stage === null ? null : progressOf(stage, fraction)
    useSession.setState({
      snapshot: {
        ...snap,
        run: { state: "busy", kind, progress, startedAt: "2026-12-31T12:00:00Z" },
      },
    })
    await expect.element(page.getByRole("button", { name: /^Cancel / })).toBeVisible()
    await settled()
    const rules = checkDesignRules(document.body)
      .filter((v) => v.rule === "never-truncated" || v.rule === "text-in-its-box")
      .map((v) => `${v.rule}: ${v.text} ${v.message}`)
    expect(rules).toEqual([])
  })
})

describe.each(SIZES)("no verdict in a %i x %i window", (...size) => {
  it.each(THEMES)("gives the whole reason once, over nothing (%s)", async (theme) => {
    const reason =
      "The safety factor went from 3.63 to 3.17 on a finer mesh: 13%, limit 10%, so neither can be trusted yet."
    await mountAt(
      size,
      {
        run: true,
        patch: (s) => (s.results === null ? s : { ...s, results: untrusted(s.results, reason) }),
      },
      { theme },
    )
    const verdict = page.getByRole("complementary", { name: "Verdict" })
    // The paragraph starts with the numbers, and the reason follows them.
    const said = verdict.getByText(
      /on a finer mesh: 13%, limit 10%, so neither can be trusted yet\.$/,
    )
    await expect.element(verdict.getByRole("heading", { name: "No verdict" })).toBeInViewport()
    await expect.element(said).toBeInViewport({ ratio: 0.99 })
    if (button("Not trusted").element().getAttribute("aria-expanded") !== "true")
      await button("Not trusted").click()
    await settled()
    expect(said.elements()).toHaveLength(1)
    expect(pressable(button("Not trusted").element())).toBe(true)
    await expect.poll(() => layoutViolations()).toEqual([])
  })
})

describe("the study tree across widths", () => {
  it("opens as the person left it in a wide window", async () => {
    await mountAt([1280, 800], { run: true })
    await expect.element(page.getByRole("treeitem").first()).toBeVisible()
  })
})

/** Where the arrows are once the camera has landed: two looks in a row find them in one place. */
const landedX = async () => {
  let before = NaN
  let x = NaN
  await expect
    .poll(
      async () => {
        before = x
        const arrows = await loadArrows()
        x = arrows.count === 0 ? NaN : arrows.x
        return Math.abs(x - before)
      },
      { interval: FOCUS_MS / 3, timeout: 10_000 },
    )
    .toBeLessThan(1)
  return x
}

describe("the view in a compact window", () => {
  it("frames the part again when a wide window is narrowed", async () => {
    const client = await mountAt([1440, 900], { run: true })
    await expect.element(page.getByRole("complementary", { name: "Verdict" })).toBeVisible()
    await page.viewport(735, 600)
    await propose(client, SHORT)
    await expect.poll(async () => (await loadArrows()).count, { timeout: 5000 }).toBeGreaterThan(40)
  })

  it("moves the part clear of a panel that opens, but never a view the person set", async () => {
    await mountAt([735, 850], {})
    const alone = await landedX()
    useUi.getState().openEditor({ kind: "material" })
    await expect
      .poll(async () => (await loadArrows()).x, { timeout: 5000 })
      .toBeLessThan(alone - 50)
    const beside = await landedX()
    // As a drag, the wheel or a view key report it.
    useUi.getState().touchCamera()
    useUi.getState().closeEditor()
    await settled()
    // Nothing says a move did not start, so this waits as long as one takes.
    await new Promise((ok) => setTimeout(ok, FOCUS_MS))
    expect(Math.abs((await landedX()) - beside)).toBeLessThan(5)
  })
})

describe("a proposed change in the list", () => {
  it("names a script that proposes, and starts the line with a capital", async () => {
    const client = await mountAt([735, 850], { commands: [IMPORT] })
    await propose(client, SHORT, { kind: "script", name: "command line" })
    await expect
      .element(page.getByRole("heading", { name: "Command line proposes 1 change" }))
      .toBeVisible()
  })

  it("counts as many changes as it lists", async () => {
    const client = await mountAt([735, 850], { commands: [IMPORT] })
    await propose(client, LONG)
    const list = page.getByRole("list", { name: "Proposed changes" })
    expect(list.getByRole("listitem").elements()).toHaveLength(LONG.length)
    await expect
      .element(page.getByRole("heading", { name: `Claude proposes ${LONG.length} changes` }))
      .toBeVisible()
  })

  it("lights its place on the part while pointed at or focused, and turns the view when pressed", async () => {
    const client = await mountAt([735, 850], { commands: [IMPORT] })
    await propose(client, LONG)
    const line = page.getByRole("button", { name: /35 N/ })
    const { proposal } = useSession.getState().snapshot ?? {}
    const item = proposal?.items.find((i) => i.sentence.includes("35 N"))
    if (item === undefined) throw new Error("no 35 N load")
    await line.hover()
    expect(useUi.getState().pointed).toEqual({ item: item.id, faces: item.faces })
    await page.getByRole("heading", { name: /^Claude proposes/ }).hover()
    expect(useUi.getState().pointed).toBeNull()
    // The same from the keyboard: Tab reaches it, and Enter turns the view.
    line.element().focus()
    expect(useUi.getState().pointed?.item).toBe(item.id)
    const asked = useUi.getState().focusRequest?.seq ?? 0
    await userEvent.keyboard("{Enter}")
    expect(useUi.getState().focusRequest?.seq).toBe(asked + 1)
    // Answering takes the light away with the list.
    await button("Accept").click()
    await expect.poll(() => useUi.getState().pointed).toBeNull()
  })
})

const LONG_NAMES = [
  "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC_FINAL_for-FEA_2026-11-28.step",
  "Robot-Arm-Link-3_Topology-Optimised_v12",
  "GDS1-flexure-wheel-revision-p7-crash-case",
  "shelf-bracket-with-gusset-and-two-slots",
]

/** The Mac app's window, connected to its server, with an update to install and an agent on it. */
const macApp = (agent: string) => {
  const snap = useSession.getState().snapshot
  if (snap === null) throw new Error("no study")
  useDesktop.setState({
    bridge: fakeBridge("darwin"),
    agentServer: { state: "listening", port: 7878, problem: null },
    update: { running: "0.1.16", update: { state: "available", version: "0.1.17" } },
  })
  useSession.setState({
    status: { state: "connected", url: "ws://127.0.0.1:7600/" },
    capabilities: SERVER_CAPABILITIES,
    snapshot: {
      ...snap,
      agents: { paused: false, connected: [{ name: agent, since: "2026-12-30T10:00:00.000Z" }] },
    },
  })
}

describe("the Mac title bar in the smallest window", () => {
  it("keeps the shown tab, the update and the agent apart and in the bar", async () => {
    const [first, second, ...others] = LONG_NAMES.map((title, i): TabView => ({
      id: `tab-${i}` as TabId,
      title,
      file: null,
      unsaved: i === 1,
      state: "idle",
      holds: "study",
    }))
    if (first === undefined || second === undefined) throw new Error("no tabs")
    const before = useDesktop.getState()
    onTestFinished(() => {
      useTabs.setState({ view: null })
      useDesktop.setState(before, true)
    })
    await mountAt([MIN_WINDOW.width, MIN_WINDOW.height], { run: true }, { mac: true })
    macApp("Claude Code")
    useTabs.setState({ view: { before: [first], shown: second, after: others, canReopen: false } })
    const bar = document.querySelector("header[data-drag-region]")
    if (bar === null) throw new Error("no title bar")
    const shown = page.getByRole("tab", { selected: true })
    await expect.element(shown).toBeInViewport({ ratio: 0.99 })
    // Room to read which study it is, not a sliver of the tab.
    expect(shown.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(120)
    for (const name of [/^Update available/, /^Claude Code/, /^All tabs/, /^New tab/, /^File/]) {
      const found = page.getByRole("button", { name })
      await expect.element(found).toBeVisible()
      const el = found.element()
      expect(pressable(el), String(name)).toBe(true)
      expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(MIN_WINDOW.width)
    }
    // Nothing under the window buttons, which macOS draws over the page.
    expect(bar.querySelector("button")?.getBoundingClientRect().left).toBeGreaterThanOrEqual(74)
  })
})
