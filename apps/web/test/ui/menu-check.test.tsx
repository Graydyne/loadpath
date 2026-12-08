import { describe, expect, it } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { ActionMenu, type MenuEntry } from "../../src/components/common/menus"
import { Button } from "../../src/components/ui/button"
import { commandById, type CommandId } from "../../src/lib/commands"

/** The right edge of an item's own label text, measured from its text, not its box. */
function labelRight(item: Element): number {
  const range = document.createRange()
  let right = -Infinity
  for (const node of item.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue
    range.selectNodeContents(node)
    right = Math.max(right, range.getBoundingClientRect().right)
  }
  return right
}

const NAVIGATION: readonly CommandId[] = [
  "view.nav.middleRotate",
  "view.nav.middlePan",
  "view.nav.rightRotate",
]

// The founder's crop: the Views menu's "Mouse: middle drag rotates" ran under its check mark and
// out of the menu, because the menu was as wide as its 76px trigger (min-w-56) and the long labels
// do not wrap. A menu is as wide as its longest row.
describe("a menu's checked row", () => {
  it("keeps clear space between its label and its check, and the label inside the menu", async () => {
    const items: MenuEntry[] = NAVIGATION.map((id, i) => ({
      label: commandById(id).label,
      icon: commandById(id).icon,
      radio: true,
      checked: i === 0,
      onSelect: () => undefined,
    }))
    items.push({ label: "Zoom about the centre", icon: "mouse", checked: true, onSelect: () => {} })
    await render(
      <div className="flex h-60 items-end justify-center">
        <ActionMenu
          open
          side="top"
          align="center"
          trigger={
            <Button variant="ghost" style={{ width: 76 }}>
              Views
            </Button>
          }
          items={items}
        />
      </div>,
    )
    await expect.element(page.getByRole("menu")).toBeVisible()
    const menu = page.getByRole("menu").element().getBoundingClientRect()
    const rows = [...document.querySelectorAll("[role=menuitemradio], [role=menuitemcheckbox]")]
    expect(rows).toHaveLength(4)
    const checks = rows.flatMap((row) => {
      const check = row.querySelector("[data-slot$=-item-indicator] svg")
      return check ? [{ row, check: check.getBoundingClientRect() }] : []
    })
    expect(checks).toHaveLength(2)
    for (const { row, check } of checks)
      expect(
        check.left - labelRight(row),
        `${row.textContent}: space before its check`,
      ).toBeGreaterThanOrEqual(4)
    for (const row of rows)
      expect(labelRight(row), `${row.textContent}: inside the menu`).toBeLessThanOrEqual(menu.right)
  })
})
