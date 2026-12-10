import { describe, expect, it } from "vitest"
import {
  BEAM_KIND,
  CONNECTOR_KIND,
  CONTACT_KIND,
  IDEALISE_KIND,
  SHELL_KIND,
  THERMAL_KIND,
  type SuggestedFix,
} from "@loadpath/contracts"
import { fixFaces, fixLabel } from "../src/lib/suggested-fix"

// The server attaches a SuggestedFix (a setup command) to checks, singular spots and the verdict.
// People see it as one verb phrase; they never see the command or its JSON.

/** One fix per command id: adding a command to the union fails here until it has a label. */
const ONE_OF_EACH = {
  "geometry.import": { cmd: "geometry.import", path: "l-bracket.step" },
  "study.new": { cmd: "study.new" },
  "selection.name": { cmd: "selection.name", name: "holes.mount", target: "f3" },
  "selection.remove": { cmd: "selection.remove", name: "holes.mount" },
  "material.assign": { cmd: "material.assign", material: "al-6061-t6" },
  "support.add": { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  "load.add": {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "-Z",
  },
  "mesh.set": { cmd: "mesh.set", size: "fine" },
  "mesh.refine": { cmd: "mesh.refine", target: "f12", size: "0.5 mm" },
  "study.set": { cmd: "study.set", targetSafetyFactor: 2 },
  "study.goal": { cmd: "study.goal", goal: { minimise: "mass" } },
  "item.update": { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
  "item.remove": { cmd: "item.remove", id: "load-1" },
  "selection.confirm": { cmd: "selection.confirm", target: { item: "load-1" }, faces: ["f12"] },
  "item.suppress": { cmd: "item.suppress", id: "load-1", suppressed: true },
  "contact.set": CONTACT_KIND.bonded.examples[0],
  "connector.add": CONNECTOR_KIND.bolt.examples[0],
  "thermal.add": THERMAL_KIND.convection.examples[0],
  "shell.set": SHELL_KIND.examples[0],
  "beam.set": BEAM_KIND.examples[0],
  "body.idealise": IDEALISE_KIND.examples[0],
} as const satisfies { readonly [K in SuggestedFix["cmd"]]: SuggestedFix & { cmd: K } }

describe("fixLabel", () => {
  it.each(Object.entries(ONE_OF_EACH))("names %s as a plain verb phrase", (_id, fix) => {
    const label = fixLabel(fix as SuggestedFix)
    expect(label).toMatch(/^[A-Z][a-z]+ [a-z]/)
    expect(label).not.toMatch(/[{}":]|\b[a-z]+\.[a-z]+\b/)
    expect(label.length).toBeLessThanOrEqual(24)
  })

  it("says what the fix does where the command alone does not", () => {
    expect(fixLabel({ cmd: "mesh.set", size: "fine" })).toBe("Use a finer mesh")
    expect(fixLabel({ cmd: "mesh.set", size: "coarse" })).toBe("Use a coarser mesh")
    expect(fixLabel({ cmd: "mesh.refine", target: "f12", size: "0.5 mm" })).toBe("Refine here")
    expect(fixLabel({ cmd: "study.set", targetSafetyFactor: 2 })).toBe("Set a target")
  })

  it("names the faces a fix acts on, so hovering its check shows them on the part", () => {
    // The ties check: refine the face part of a bond missed.
    expect(fixFaces({ cmd: "mesh.refine", target: { faces: ["f6"] }, size: "1.5 mm" })).toEqual([
      "f6",
    ])
    expect(fixFaces({ cmd: "mesh.set", size: "fine" })).toEqual([])
    expect(fixFaces({ cmd: "mesh.refine", target: "face.top", size: "1 mm" })).toEqual([])
  })
})
