import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MIN_WINDOW } from "@loadpath/contracts/desktop"
import { Workspace } from "../../src/components/shell/Workspace"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { checkDesignRules } from "../../src/gallery/design-rules"
import { mockStudy } from "../../src/gallery/seed"
import { BESIDE_MIN_WIDTH, isCompact } from "../../src/lib/panels"
import { refresh, useSession } from "../../src/state/session-store"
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

async function mountAt(
  [width, height]: readonly [number, number],
  study: Parameters<typeof mockStudy>[0],
) {
  await page.viewport(width, height)
  localStorage.clear()
  useUi.setState(FRESH, true)
  const client = await mockStudy(study)
  onTestFinished(() => client.close())
  await render(
    <TooltipProvider>
      <div className="dark">
        <Workspace />
      </div>
    </TooltipProvider>,
  )
  return client
}

/** Propose as an agent; the proposal is on screen when this settles. */
async function propose(client: Awaited<ReturnType<typeof mockStudy>>, commands: ProposedCommands) {
  const r = await client.execute({ cmd: "study.apply", commands, propose: true }, CLAUDE)
  expect(r.ok).toBe(true)
  await refresh()
  await expect.element(page.getByRole("complementary", { name: "Proposal" })).toBeVisible()
}

const layoutViolations = () =>
  checkDesignRules(document.body)
    .filter((v) => LAYOUT_RULES.has(v.rule))
    .map((v) => `${v.rule}: ${v.where} ${v.message}`)

/** Whether a click anywhere in the button lands on it: on screen and under nothing. */
const pressable = (el: Element) => {
  const r = el.getBoundingClientRect()
  return [
    [r.left + 3, r.top + 3],
    [r.right - 3, r.top + 3],
    [r.left + 3, r.bottom - 3],
    [r.right - 3, r.bottom - 3],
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
      if (document.elementFromPoint(x, y)?.tagName !== "CANVAS") continue
      const i = (Math.round(y * k) * image.width + Math.round(x * k)) * 4
      const [r = 0, g = 0, b = 0] = [px[i], px[i + 1], px[i + 2]]
      if (r - g > 25 && b - g > 25) {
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
    const last = page.getByText(/criteria/).last()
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

describe("the study tree across widths", () => {
  it("opens as the person left it in a wide window", async () => {
    await mountAt([1280, 800], { run: true })
    await expect.element(page.getByRole("treeitem").first()).toBeVisible()
  })
})

/** Where the arrows are once the camera has landed (its move takes 700 ms). */
const settledX = async () => {
  await new Promise((ok) => setTimeout(ok, 1200))
  return (await loadArrows()).x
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
    const alone = await settledX()
    useUi.getState().openEditor({ kind: "material" })
    const beside = await settledX()
    expect(beside).toBeLessThan(alone - 50)
    // As a drag, the wheel or a view key report it.
    useUi.getState().touchCamera()
    useUi.getState().closeEditor()
    expect(Math.abs((await settledX()) - beside)).toBeLessThan(5)
  })
})
