import type { UpdateView } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { cleanup, render } from "vitest-browser-react"
import type { DesktopBridge } from "../../src/client/desktop-bridge"
import { TitleBar } from "../../src/components/shell/TitleBar"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { mockStudy } from "../../src/gallery/seed"
import { useDesktop } from "../../src/state/desktop-store"

/*
 * The app's update in the title bar, rendered in each state the way main pushes it: nothing while
 * up to date, then one button whose words follow the updater, and a popover with the actions.
 * The bridge is a stand-in that records what the person pressed.
 */

const at = (update: UpdateView["update"]): UpdateView => ({ running: "0.1.0", update })

const noop = () => undefined

async function mountWith(update: UpdateView, width = 1200) {
  const pressed: string[] = []
  const bridge: DesktopBridge = {
    version: 1,
    platform: "darwin",
    server: { url: "ws://127.0.0.1:7600/", token: "test" },
    agentServer: { state: "listening", port: 7878, problem: null },
    openStepDialog: () => Promise.resolve(null),
    pathForFile: () => "",
    setTheme: noop,
    fullScreen: { get: () => Promise.resolve(false), onChange: () => noop },
    agents: {
      onChange: () => noop,
      reconnect: () => Promise.resolve(null),
      clients: () => Promise.resolve(null),
      connect: () => Promise.resolve(null),
      disconnect: () => Promise.resolve(null),
    },
    updates: {
      get: () => Promise.resolve(update),
      onChange: () => noop,
      restart: () => {
        pressed.push("restart")
        return Promise.resolve({ state: "refused", reason: "Bracket is running." })
      },
      dismiss: () => pressed.push("dismiss"),
      download: () => pressed.push("download"),
      skip: () => pressed.push("skip"),
      check: () => Promise.resolve(null),
      onCheckRequested: () => noop,
      checkHere: noop,
    },
  }
  const client = await mockStudy({ commands: [] })
  useDesktop.setState({ bridge, update, restartRefused: null })
  onTestFinished(() => {
    client.close()
    useDesktop.setState({ bridge: null, update: null, restartRefused: null })
  })
  await render(
    <TooltipProvider>
      <div style={{ width }}>
        <TitleBar />
      </div>
    </TooltipProvider>,
  )
  return pressed
}

const pill = (name: string | RegExp) => page.getByRole("button", { name })

describe("the update button in the title bar", () => {
  it("shows nothing while Loadpath is up to date, checking, or after a quiet failed check", async () => {
    for (const update of [
      at({ state: "idle", checkedAt: null }),
      at({ state: "checking" }),
      at({ state: "off", reason: "Run from source." }),
      at({ state: "failed", stage: "check", error: "offline", retryAt: "2026-12-07T11:00:00Z" }),
    ]) {
      useDesktop.setState({ update })
      await mountWith(update)
      await expect.element(page.getByRole("button", { name: /^Search/ }).last()).toBeVisible()
      expect(document.querySelector("[data-stable-slot=update]"), update.update.state).toBeNull()
    }
  })

  it("offers an available version, and Install downloads it", async () => {
    const pressed = await mountWith(at({ state: "available", version: "0.2.0" }))
    await pill("Update available").click()
    await expect.element(page.getByText("Loadpath 0.2.0 is available.")).toBeVisible()
    await expect
      .element(page.getByRole("link", { name: "Release notes" }))
      .toHaveAttribute("href", "https://github.com/Graydyne/loadpath/releases/tag/v0.2.0")
    await page.getByRole("button", { name: "Install" }).click()
    expect(pressed).toEqual(["download"])
  })

  it("skips a version", async () => {
    const pressed = await mountWith(at({ state: "available", version: "0.2.0" }))
    await pill("Update available").click()
    await page.getByRole("button", { name: "Skip this version" }).click()
    expect(pressed).toEqual(["skip"])
  })

  // Later took the button away too, and the update could not be installed again until the app
  // was restarted or the person thought to check for updates.
  it("closes on Later, and the button stays for when they are ready", async () => {
    for (const [update, name] of [
      [at({ state: "available", version: "0.2.0" }), "Update available"],
      [at({ state: "ready", version: "0.2.0", asked: null }), "Restart to update"],
    ] as const) {
      const pressed = await mountWith(update)
      await pill(name).click()
      await page.getByRole("button", { name: "Later" }).click()
      expect(pressed).toEqual(["dismiss"])
      await expect.element(page.getByRole("button", { name: "Later" })).not.toBeInTheDocument()
      await expect.element(pill(name)).toBeVisible()
      await cleanup()
    }
  })

  it("counts the download in its words and in the popover", async () => {
    await mountWith(at({ state: "downloading", version: "0.2.0", percent: 42 }))
    await pill(/Downloading 42%/).click()
    await expect.element(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "42")
  })

  it("restarts once ready, and says why when a run holds it back", async () => {
    const pressed = await mountWith(at({ state: "ready", version: "0.2.0", asked: null }))
    await pill("Restart to update").click()
    await page.getByRole("button", { name: "Restart", exact: true }).click()
    expect(pressed).toEqual(["restart"])
    await expect.element(page.getByText("Bracket is running.", { exact: false })).toBeVisible()
  })

  it("names the agent that asked for a restart", async () => {
    await mountWith(
      at({ state: "ready", version: "0.2.0", asked: { by: "Claude", at: "2026-12-07T10:00:00Z" } }),
    )
    await pill("Restart to update").click()
    await expect
      .element(
        page.getByText("Claude asks you to restart now. It also installs when you quit.", {
          exact: false,
        }),
      )
      .toBeVisible()
    await expect.element(page.getByRole("button", { name: "Not now" })).toBeVisible()
  })

  it("has nothing to press while it restarts", async () => {
    await mountWith(at({ state: "restarting", version: "0.2.0" }))
    // Named by its words alone: the spinner once added "Restarting" to its name.
    await page.getByRole("button", { name: "Restarting…", exact: true }).click()
    await expect.element(page.getByText("Restarting to install Loadpath 0.2.0.")).toBeVisible()
    expect(page.getByRole("button", { name: "Restart", exact: true }).elements()).toEqual([])
  })

  it("shows a failed download plainly, and Retry downloads again", async () => {
    const pressed = await mountWith(
      at({
        state: "failed",
        stage: "download",
        version: "0.2.0",
        error:
          "Loadpath could not reach the update server. Check the internet connection, then retry.",
        retryAt: "2026-12-07T11:00:00Z",
      }),
    )
    await pill("Update failed").click()
    await expect.element(page.getByText(/could not reach the update server/)).toBeVisible()
    await page.getByRole("button", { name: "Retry" }).click()
    expect(pressed).toEqual(["download"])
  })

  it("shows a restart that never came plainly, and Retry restarts again", async () => {
    const pressed = await mountWith(
      at({
        state: "failed",
        stage: "install",
        version: "0.2.0",
        error: "Loadpath did not restart to install it. Try again, or quit and reopen Loadpath.",
        retryAt: "2026-12-07T11:00:00Z",
      }),
    )
    await pill("Update failed").click()
    await expect.element(page.getByText("Loadpath 0.2.0 did not install.")).toBeVisible()
    await page.getByRole("button", { name: "Retry" }).click()
    expect(pressed).toEqual(["restart"])
  })

  it("keeps only its icon in a narrow window, still named for screen readers", async () => {
    await mountWith(at({ state: "available", version: "0.2.0" }), 440)
    const button = pill("Update available")
    await expect.element(button).toBeVisible()
    expect(button.element().getBoundingClientRect().width).toBeLessThan(40)
    const bar = document.querySelector("header[data-drag-region]")?.getBoundingClientRect()
    const box = button.element().getBoundingClientRect()
    expect(bar !== undefined && box.right <= bar.right && box.left >= bar.left).toBe(true)
  })
})
