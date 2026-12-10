import { InterfaceIdSchema } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { ContactPanel, parseFriction } from "../../src/components/inspector/ContactPanel"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { mockStudy } from "../../src/gallery/seed"
import { useSession } from "../../src/state/session-store"
import { previewFacesOf, useUi } from "../../src/state/ui-store"

/*
 * The Contact panel (assemblies specs 02 and 03): a bond across a gap says how far apart the faces
 * are, and while the panel is open its two sides are shown on the part, one at a time on hover.
 */

const BOND = InterfaceIdSchema.make("i1")

describe("the Contact panel", () => {
  it("says the gap, offers the kinds that fit and shows the sides on the part", async () => {
    const client = await mockStudy({ commands: [] })
    onTestFinished(() => {
      client.close()
      useUi.getState().closeEditor()
    })
    const base = useSession.getState().snapshot
    if (base === null) throw new Error("no snapshot")
    const snap = {
      ...base,
      connections: [
        {
          interface: BOND,
          between: ["the base plate", "the strap"] as const,
          handles: ["body1", "body2"] as const,
          shape: "parallelGap" as const,
          status: "set" as const,
          kind: "bonded" as const,
          proposal: null,
          fits: ["bonded", "free"] as const,
          reason: "The base plate and the strap are 0.1 mm apart over 800 mm².",
          distance: 0.1,
          item: null,
          friction: null,
          faces: [["f5"], ["f6"]] as const,
        },
      ],
    }
    await render(
      <TooltipProvider>
        <div className="w-[360px]">
          <ContactPanel snap={snap} id={BOND} />
        </div>
      </TooltipProvider>,
    )
    await expect
      .element(page.getByText("0.1 mm apart; the faces are tied across it."))
      .toBeVisible()
    await expect.element(page.getByRole("radio", { name: "Bonded" })).toBeChecked()
    await expect.element(page.getByRole("radio", { name: "Free" })).toBeVisible()
    expect(page.getByRole("radio", { name: "Contact" }).elements()).toHaveLength(0)
    // Both sides while it is open; one side while its chip is hovered.
    expect(previewFacesOf(useUi.getState())).toEqual(["f5", "f6"])
    await page.getByRole("button", { name: "the strap" }).hover()
    expect(previewFacesOf(useUi.getState())).toEqual(["f6"])
  })

  it("asks for friction only for contact, empty meaning frictionless, and refuses a coefficient past 1", async () => {
    const client = await mockStudy({ commands: [] })
    onTestFinished(() => {
      client.close()
      useUi.getState().closeEditor()
    })
    const base = useSession.getState().snapshot
    if (base === null) throw new Error("no snapshot")
    const snap = {
      ...base,
      connections: [
        {
          interface: BOND,
          between: ["the base", "the block"] as const,
          handles: ["body1", "body2"] as const,
          shape: "coincident" as const,
          status: "set" as const,
          kind: "bonded" as const,
          proposal: null,
          fits: ["bonded", "free", "contact"] as const,
          reason: "The base and the block are bonded where they touch over 400 mm².",
          distance: 0,
          item: null,
          friction: null,
          faces: [["f5"], ["f6"]] as const,
        },
      ],
    }
    await render(
      <TooltipProvider>
        <div className="w-[360px]">
          <ContactPanel snap={snap} id={BOND} />
        </div>
      </TooltipProvider>,
    )
    expect(page.getByLabelText("Friction").elements()).toHaveLength(0)
    await page.getByRole("radio", { name: "Contact" }).click()
    const friction = page.getByLabelText("Friction")
    await expect.element(friction).toHaveAttribute("placeholder", "Frictionless")
    await friction.fill("1.5")
    await expect.element(page.getByText("A number from 0 to 1.").first()).toBeVisible()
  })
})

describe("the friction field's text", () => {
  it("reads empty as frictionless, a coefficient from 0 to 1, and anything else as an error", () => {
    expect(parseFriction("")).toBeNull()
    expect(parseFriction(" 0.2 ")).toBe(0.2)
    expect(parseFriction("1.2")).toEqual({ error: "A number from 0 to 1." })
    expect(parseFriction("grippy")).toEqual({ error: "A number from 0 to 1." })
  })
})
