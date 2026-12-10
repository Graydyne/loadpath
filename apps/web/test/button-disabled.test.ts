import { describe, expect, it } from "vitest"
import { buttonVariants } from "../src/components/ui/button"

// A blocked "Run study" stays focusable (Base UI `focusableWhenDisabled`) so its tooltip can say
// why. Base UI then sets aria-disabled, not `disabled`, and the button once looked enabled.
describe("Button disabled look", () => {
  it("dims and stops pressing on aria-disabled as well as disabled", () => {
    const cls = buttonVariants().split(" ")
    expect(cls).toContain("disabled:opacity-50")
    expect(cls).toContain("aria-disabled:opacity-50")
    expect(cls.find((c) => c.endsWith("scale-[0.97]"))).toContain("not-aria-disabled:")
  })
})
