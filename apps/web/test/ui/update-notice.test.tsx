import type { UpdateView } from "@loadpath/contracts"
import { useEffect } from "react"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { UpdateNotice } from "../../src/components/update/UpdateLine"
import { Toaster } from "../../src/components/ui/sonner"
import { useDesktop } from "../../src/state/desktop-store"

const ready: UpdateView = {
  running: "0.1.0",
  update: { state: "ready", version: "0.2.0", asked: null },
}

/** The update arrives the frame after the notice mounts, as it can just after launch. */
function ArrivesNextFrame() {
  useEffect(() => {
    const frame = requestAnimationFrame(() => useDesktop.setState({ update: ready }))
    return () => cancelAnimationFrame(frame)
  }, [])
  return null
}

// The packaged app crashed (React's "maximum update depth") the moment an update was ready: the
// notice read the store through a selector that made a new line object on every read.
describe("the update notice", () => {
  it("shows the line once an update is ready, and Later puts it away", async () => {
    useDesktop.setState({ update: null, restartRefused: null, updateDismissed: null })
    onTestFinished(() =>
      useDesktop.setState({ update: null, restartRefused: null, updateDismissed: null }),
    )
    await render(
      <>
        <Toaster />
        <UpdateNotice />
        <ArrivesNextFrame />
      </>,
    )
    await expect
      .element(page.getByText("Update ready: Loadpath 0.2.0. Restart to update."))
      .toBeVisible()
    // It stays until the person answers. The notice once dismissed its (unshown) line at mount;
    // sonner delivers a dismissal a frame or two late, and that removed the line shown meanwhile.
    await new Promise((done) => setTimeout(done, 500))
    const toasts = [...document.querySelectorAll("[data-sonner-toast]")]
    expect(toasts.map((t) => t.getAttribute("data-removed"))).toEqual(["false"])
    await page.getByRole("button", { name: "Later" }).click()
    await expect
      .element(page.getByText("Update ready: Loadpath 0.2.0. Restart to update."))
      .not.toBeInTheDocument()
  })
})
