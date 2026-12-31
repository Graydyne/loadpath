import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { beforeEach, describe, expect, it } from "vitest"
import type { Editor, Mode } from "../src/state/editor"
import { useUi } from "../src/state/ui-store"

const FORCE: Editor = { kind: "load", target: { new: "force" } }
const EDIT_FIXED: Editor = { kind: "fixture", target: { edit: "support-1" } }

const ui = () => useUi.getState()

beforeEach(() => useUi.setState(useUi.getInitialState(), true))

describe("impossible UI states do not build", () => {
  it("an editor works on a new item or an existing one, never both or neither", () => {
    // @ts-expect-error: new and existing at once
    const both: Editor = { kind: "fixture", target: { new: "fixed", edit: "support-1" } }
    // @ts-expect-error: neither
    const neither: Editor = { kind: "load", target: {} }
    // @ts-expect-error: a fixture editor can't start a load kind
    const wrongKind: Editor = { kind: "fixture", target: { new: "force" } }
    // @ts-expect-error: material has no item to target
    const targeted: Editor = { kind: "material", target: { new: "fixed" } }
    expect([both, neither, wrongKind, targeted]).toHaveLength(4)
  })

  it("the pointer edits, probes or neither, never both", () => {
    // @ts-expect-error: probing with an editor open
    const probingEditor: Mode = { kind: "probing", editor: FORCE }
    // @ts-expect-error: editing nothing
    const editingNothing: Mode = { kind: "editing" }
    expect([probingEditor, editingNothing]).toHaveLength(2)
  })

  it("has no public patch, only named actions", () => {
    // @ts-expect-error: `set` is gone
    expect(useUi.getState().set).toBeUndefined()
  })
})

describe("the UI mode", () => {
  it("opening an editor stops probing, and probing closes the editor", () => {
    ui().toggleProbing()
    ui().openEditor(FORCE, [])
    expect(ui().mode).toEqual({ kind: "editing", editor: FORCE })
    ui().toggleProbing()
    expect(ui().mode).toEqual({ kind: "probing" })
    ui().toggleProbing()
    expect(ui().mode).toEqual({ kind: "idle" })
  })

  it("closing an editor or showing a plot leaves probing alone", () => {
    ui().toggleProbing()
    ui().closeEditor()
    ui().showPlot("displacement")
    expect(ui().mode).toEqual({ kind: "probing" })
  })

  it("showing a plot closes the editor", () => {
    ui().openEditor(EDIT_FIXED, [])
    ui().showPlot("safetyFactor")
    expect(ui()).toMatchObject({ mode: { kind: "idle" }, plot: "safetyFactor" })
  })
})

// The store's raw setState would skip the named actions and their invariants; only the stores
// themselves, the states gallery and tests (which seed fixed states) may call it.
describe("store patches", () => {
  const src = fileURLToPath(new URL("../src", import.meta.url))
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory()
        ? files(join(dir, d.name))
        : /\.tsx?$/.test(d.name)
          ? [join(dir, d.name)]
          : [],
    )
  it("stay inside src/state and the gallery", () => {
    const outside = files(src)
      .map((f) => relative(src, f))
      .filter((f) => !f.startsWith("state/") && !f.startsWith("gallery/"))
      .filter((f) => /\buse(Ui|Session)\.setState\(/.test(readFileSync(join(src, f), "utf8")))
    expect(outside).toEqual([])
  })
})

// State-machine audit #7: Deformed and Animate were two switches, so "animating, not deformed" was
// reachable (Animate pressed, nothing moving, frames drawn nonstop). One value holds the three
// states there are.
const resetDeformation = () => useUi.setState({ deformation: "deformed" })

describe("deformation", () => {
  it("turning Deformed off stops the animation", () => {
    resetDeformation()
    useUi.getState().toggleAnimate()
    expect(useUi.getState().deformation).toBe("animating")
    useUi.getState().toggleDeformed()
    expect(useUi.getState().deformation).toBe("undeformed")
  })
  it("animating draws the deformed shape; stopping it keeps the shape deformed", () => {
    useUi.setState({ deformation: "undeformed" })
    useUi.getState().toggleAnimate()
    expect(useUi.getState().deformation).toBe("animating")
    useUi.getState().toggleAnimate()
    expect(useUi.getState().deformation).toBe("deformed")
  })
  it("reads an agent's view.set as one of the three, however its two fields combine", () => {
    resetDeformation()
    useUi.getState().applyView({ deformed: false, animate: true })
    expect(useUi.getState().deformation).toBe("animating")
    useUi.getState().applyView({ animate: false })
    expect(useUi.getState().deformation).toBe("deformed")
    useUi.getState().applyView({ deformed: false })
    expect(useUi.getState().deformation).toBe("undeformed")
  })
})

describe("plot options an agent sets with view.set", () => {
  it("reads deformed as on or off, the automatic scale, or a factor", () => {
    ui().applyView({ deformed: 1 })
    expect([ui().deformation, ui().deformScale]).toEqual(["deformed", 1])
    ui().applyView({ deformed: false })
    expect([ui().deformation, ui().deformScale]).toEqual(["undeformed", 1])
    ui().applyView({ deformed: true })
    expect([ui().deformation, ui().deformScale]).toEqual(["deformed", 1])
    ui().applyView({ deformed: "auto" })
    expect(ui().deformScale).toBe("auto")
  })

  it("keeps a legend range per plot", () => {
    ui().applyView({ plot: "vonMises", range: { max: 200 } })
    ui().applyView({ plot: "displacement" })
    expect(ui().ranges).toEqual({ vonMises: { max: 200 } })
    ui().applyView({ range: "auto" })
    expect(ui().ranges).toEqual({ vonMises: { max: 200 }, displacement: "auto" })
  })

  it("shows the safety-factor plot when the below-target view is asked for", () => {
    ui().applyView({ plot: "vonMises", fos: "belowTarget" })
    expect([ui().plot, ui().fos]).toEqual(["safetyFactor", "belowTarget"])
  })

  it("sets the outline and the isolate view", () => {
    ui().applyView({ undeformed: true, isolate: "singular" })
    expect([ui().undeformed, ui().isolate]).toEqual([true, true])
    ui().applyView({ isolate: null })
    expect(ui().isolate).toBe(false)
  })
})

describe("the stress switch", () => {
  it("takes an agent's view.set stress and keeps it until changed, whatever plot is shown", () => {
    useUi.setState({ stress: "averaged", plot: "displacement" })
    useUi.getState().applyView({ stress: "element" })
    expect(useUi.getState().stress).toBe("element")
    expect(useUi.getState().plot).toBe("displacement")
    useUi.getState().applyView({ plot: "vonMises" })
    expect(useUi.getState().stress).toBe("element")
  })
  it("shows the stress plot when a person flips it", () => {
    useUi.setState({ stress: "averaged", plot: "error" })
    useUi.getState().setStress("element")
    expect(useUi.getState()).toMatchObject({ stress: "element", plot: "vonMises" })
  })
})

describe("the mesh quality plot", () => {
  // The run's results were there, and the view still showed the mesh coloured by quality.
  it("gives way to whatever shows a result: a finished run, a plot, a stress or a factor", () => {
    const at = { at: [0, 0, 0] } as unknown as Parameters<
      ReturnType<typeof useUi.getState>["showWeakestSpot"]
    >[0]
    const shows: Readonly<Record<string, () => void>> = {
      showNewResult: () => useUi.getState().showNewResult("static"),
      showPlot: () => useUi.getState().showPlot("displacement"),
      setStress: () => useUi.getState().setStress("element"),
      setFos: () => useUi.getState().setFos("belowTarget"),
      showWeakestSpot: () => useUi.getState().showWeakestSpot(at),
      resetResultView: () => useUi.getState().resetResultView(),
      "view.set plot": () => useUi.getState().applyView({ plot: "vonMises" }),
    }
    for (const [name, show] of Object.entries(shows)) {
      useUi.getState().showMeshQuality(true)
      show()
      expect(useUi.getState().meshQuality, name).toBe(false)
      expect(useUi.getState().plot, name).not.toBeNull()
    }
  })

  it("shows over the plot when an agent asks for it, and hiding it brings the plot back", () => {
    useUi.getState().applyView({ plot: "displacement", meshQuality: true })
    expect(useUi.getState()).toMatchObject({ plot: "displacement", meshQuality: true })
    useUi.getState().showMeshQuality(false)
    expect(useUi.getState()).toMatchObject({ plot: "displacement", meshQuality: false })
  })
})
