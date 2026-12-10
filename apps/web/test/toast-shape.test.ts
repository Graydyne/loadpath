import { describe, expect, it, vi } from "vitest"

const toast = Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() })
vi.mock("sonner", () => ({ toast }))

const { notify } = await import("../src/lib/toast")
type Notice = import("../src/lib/toast").Notice

/*
 * A toast has at most one action, so its text keeps the toast's width and a choice between two
 * things goes to a dialog. The type is the guard (typecheck runs over this file): each
 * @ts-expect-error below fails the build the day Notice accepts a second button.
 */

const open = { label: "Open file", onClick: () => undefined }

describe("a toast", () => {
  it("takes one action at most", () => {
    const notices: Notice[] = [
      { message: "Saved." },
      { message: "Saved.", action: open },
      // @ts-expect-error a second button: use a dialog
      { message: "Restore?", action: open, cancel: open },
      // @ts-expect-error a list of actions: use a dialog
      { message: "Restore?", actions: [open, open] },
      // @ts-expect-error custom content with its own buttons: use a dialog or the panel
      { message: "Restore?", jsx: null },
    ]
    expect(notices).toHaveLength(5)
  })

  it("hands sonner the one action and nothing else", () => {
    notify({ tone: "error", message: "Solve failed.", description: "Try again.", action: open })
    expect(toast.error).toHaveBeenCalledWith("Solve failed.", {
      id: "error:Solve failed.",
      description: "Try again.",
      action: open,
    })
  })

  // The same notice again (a command failing twice in a row) replaces the toast where it stands,
  // instead of sliding a copy in on top of it: one thing said once, and no second entrance.
  it("said twice is one toast, updated in place", () => {
    toast.mockClear()
    notify({ message: "Saved." })
    notify({ message: "Saved." })
    notify({ message: "Exported." })
    const ids = toast.mock.calls.map((c) => (c[1] as { id: string }).id)
    expect(ids).toEqual(["info:Saved.", "info:Saved.", "info:Exported."])
  })
})
