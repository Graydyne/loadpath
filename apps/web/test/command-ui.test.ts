import { describe, expect, it } from "vitest"
import { shallow } from "zustand/shallow"
import { commandUi } from "../src/components/shell/command-context"
import { useUi } from "../src/state/ui-store"

// Every ribbon menu, the title bar, the view bar and the palette re-render when what commands read
// of the UI store changes. A view change used to be part of it: each standard view, fit or "show
// me this spot" re-rendered the whole chrome on the camera move's first frame (80-180 ms at 4x CPU
// throttling), so the turn started with a jump.
const watched = () => commandUi(useUi.getState())

describe("what commands read of the UI store", () => {
  it("does not change while the camera moves", () => {
    const before = watched()
    const ui = useUi.getState()
    ui.requestView("top")
    ui.focusAt([1, 2, 3])
    ui.askView({ kind: "previous" })
    ui.touchCamera()
    expect(shallow(before, watched())).toBe(true)
  })

  it("changes with what commands do show", () => {
    const before = watched()
    useUi.getState().setTheme(useUi.getState().theme === "dark" ? "light" : "dark")
    expect(shallow(before, watched())).toBe(false)
  })
})
