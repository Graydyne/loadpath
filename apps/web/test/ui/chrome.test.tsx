import type { CommandJson } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { page, userEvent } from "vitest/browser"
import { BRACKET_SETUP } from "../../src/gallery/seed"
import { useUi } from "../../src/state/ui-store"
import { keys } from "./driver"
import { items, mountChrome } from "./harness"

/*
 * The chrome driven the way a person drives it: real keys, real clicks, in a real browser, on the
 * mock session (docs/exemplars/excalidraw-penpot-ui.md §5). Keys are typed as the shortcut table
 * spells them, so a test presses what the sheet tells a person to press.
 */

const row = (name: string) => page.getByRole("treeitem", { name })

describe("the shortcut sheet", () => {
  it("opens with ?, finds Undo by its keys, and closes with Escape", async () => {
    await mountChrome()
    await keys.press("?")
    const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" })
    await expect.element(sheet).toBeVisible()
    await keys.type("mod z")
    await expect.element(sheet.getByText("Undo", { exact: true })).toBeVisible()
    await expect.element(sheet.getByText("Fit view", { exact: true })).not.toBeInTheDocument()
    await keys.press("escape")
    await expect.element(sheet).not.toBeInTheDocument()
  })
})

describe("renaming in the tree", () => {
  it("selects the whole name, and Tab keeps it and renames the next row", async () => {
    const two: CommandJson[] = [
      ...BRACKET_SETUP,
      { cmd: "load.add", kind: "force", target: "hole1", value: "200 N", direction: "-Z" },
    ]
    await mountChrome(two)
    await row("Force-1").click()
    await keys.press("f2")
    const field = page.getByRole("textbox", { name: "New name" })
    await expect.element(field).toHaveValue("Force-1")
    const input = field.element() as HTMLInputElement
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Force-1".length])
    await keys.type("Bolt load")
    await keys.press("tab")
    await expect.element(row("Bolt load")).toBeVisible()
    await expect.element(field).toHaveValue("Force-2")
    await keys.press("escape")
    await expect.element(field).not.toBeInTheDocument()
    expect(items().map((i) => i.label)).toContain("Force-2")
  })

  it("keeps the old name on Escape", async () => {
    await mountChrome()
    await row("Force-1").click()
    await keys.press("f2")
    await keys.type("Nothing")
    await keys.press("escape")
    await expect.element(row("Force-1")).toBeVisible()
    expect(items().map((i) => i.label)).not.toContain("Nothing")
  })
})

describe("the suppress toggle", () => {
  it("shows on hover, suppresses in one click, and stays while on", async () => {
    await mountChrome()
    await row("Force-1").hover()
    const toggle = page.getByRole("button", { name: "Suppress Force-1" })
    await expect.element(toggle).toBeVisible()
    await toggle.click()
    await expect.poll(() => items().find((i) => i.label === "Force-1")?.suppressed).toBe(true)
    // Away from the row, the pressed toggle still says what it is.
    await userEvent.unhover(row("Force-1"))
    const on = page.getByRole("button", { name: "Unsuppress Force-1" })
    await expect.element(on).toBeVisible()
    await expect.element(on).toHaveAttribute("aria-pressed", "true")
  })
})

describe("recent commands", () => {
  it("head the palette once run", async () => {
    await mountChrome()
    await keys.press("mod+k")
    await keys.type("switch theme")
    await keys.press("enter")
    await expect.poll(() => useUi.getState().recentCommands).toEqual(["app.theme"])
    await expect.poll(() => useUi.getState().paletteOpen).toBe(false)
    await keys.press("mod+k")
    const recent = page.getByRole("group", { name: "Recent" })
    await expect.element(recent.getByRole("option", { name: "Switch theme" })).toBeVisible()
  })
})

describe("revealing a row", () => {
  it("brings the row an agent selects into view", async () => {
    const many: CommandJson[] = [
      ...BRACKET_SETUP,
      ...Array.from({ length: 14 }, (): CommandJson => ({
        cmd: "load.add",
        kind: "force",
        target: "hole1",
        value: "10 N",
        direction: "-Z",
      })),
    ]
    const { agent } = await mountChrome(many, { treeHeight: 240 })
    const last = items().at(-1)
    expect(last).toBeDefined()
    const target = row(last?.label ?? "")
    await expect.poll(() => inView(target.element())).toBe(false)
    await agent({ cmd: "selection.set", target: last?.id ?? "" })
    await expect.element(target).toHaveAttribute("aria-selected", "true")
    await expect.poll(() => inView(target.element())).toBe(true)
  })
})

describe("the hint line", () => {
  it("says the keys for what the person is doing, and nothing at rest", async () => {
    await mountChrome()
    const line = page.getByRole("status").filter({ hasText: /Esc|Click/ })
    await expect.element(line).not.toBeInTheDocument()
    useUi.getState().toggleProbing()
    await expect.element(page.getByText("Click the part to probe, Esc to stop")).toBeVisible()
  })
})

/** Whether the element is whole inside its scrolling tree. */
function inView(el: Element): boolean {
  const view = el.closest("[data-tree-scroll]")
  if (view === null) return false
  const v = view.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  return r.top >= v.top && r.bottom <= v.bottom
}
