import { describe, expect, it } from "vitest"
import {
  type CommandName,
  VIEW_FOCUS_SPOTS,
  ViewSetSchema,
  commandCatalog,
  decodeCommand,
} from "@loadpath/contracts"
import { Result } from "effect"
import { COMMANDS, type CommandId } from "../src/lib/commands"

/*
 * Agent parity: whatever a person can do from the app's commands, an agent can do through the
 * catalog (CLI, MCP, RPC). Every UI command names the catalog command that does the same, with
 * the view.set field when it is a display setting, or is pure app chrome, with the reason. The
 * map is a Record over CommandId, so a new UI command does not compile until it is placed here.
 */

type ViewSetting = Exclude<keyof typeof ViewSetSchema.fields, "cmd">
type Parity =
  | { readonly cmd: Exclude<CommandName, "view.set"> }
  | { readonly cmd: "view.set"; readonly field: ViewSetting }
  | { readonly chrome: string }

const SUPPORTS = { cmd: "support.add" } as const
const LOADS = { cmd: "load.add" } as const
const VIEW = { cmd: "view.focus" } as const

const PARITY: Readonly<Record<CommandId, Parity>> = {
  "geometry.open": { cmd: "geometry.import" },
  "geometry.sample": { cmd: "geometry.import" },
  "geometry.solidcraft": { cmd: "geometry.import" },
  "study.material": { cmd: "material.assign" },
  "study.settings": { cmd: "study.set" },
  "study.check": { cmd: "study.check" },
  "fixture.fixed": SUPPORTS,
  "fixture.pinned": SUPPORTS,
  "fixture.sliding": SUPPORTS,
  // The advisors' suggestions are the suggestTargets of study.check's NoSupports and NoLoads.
  "fixture.advisor": { cmd: "study.check" },
  "load.force": LOADS,
  "load.pressure": LOADS,
  "load.bearing": LOADS,
  "load.remote": LOADS,
  "load.gravity": LOADS,
  "load.advisor": { cmd: "study.check" },
  "mesh.settings": { cmd: "mesh.set" },
  "mesh.control": { cmd: "mesh.refine" },
  "view.mesh": { cmd: "view.set", field: "meshView" },
  "study.run": { cmd: "study.run" },
  "run.problems": { cmd: "study.check" },
  "plot.stress": { cmd: "view.set", field: "plot" },
  "plot.displacement": { cmd: "view.set", field: "plot" },
  "plot.fos": { cmd: "view.set", field: "plot" },
  "results.deformed": { cmd: "view.set", field: "deformed" },
  "results.animate": { cmd: "view.set", field: "animate" },
  // results.probe with pin: true puts the same marker up.
  "results.probe": { cmd: "results.probe" },
  "results.clearProbes": { cmd: "view.set", field: "probes" },
  "results.rainbow": { cmd: "view.set", field: "colormap" },
  "results.turbo": { cmd: "view.set", field: "colormap" },
  "results.banded": { cmd: "view.set", field: "banded" },
  "report.open": { cmd: "report.export" },
  "report.export": { cmd: "report.export" },
  "study.save": { cmd: "study.save" },
  "edit.undo": { cmd: "history.undo" },
  "edit.redo": { cmd: "history.redo" },
  "app.palette": { chrome: "Opens the command palette, the person's way to find these commands." },
  "view.fit": VIEW,
  "view.front": VIEW,
  "view.back": VIEW,
  "view.left": VIEW,
  "view.right": VIEW,
  "view.top": VIEW,
  "view.bottom": VIEW,
  "view.iso": VIEW,
  "view.edges": { cmd: "view.set", field: "edges" },
  "app.theme": { chrome: "The person's own light or dark preference, kept in their browser." },
  "app.dock": { chrome: "Shows or hides the activity panel, which already lists what agents did." },
  "agents.pause": { cmd: "agents.pause" },
  "demo.agent": { chrome: "Plays the scripted agent session of the in-browser demo." },
  "app.shortcuts": { chrome: "Lists the keyboard shortcuts, which only a person types." },
}

describe("agent parity", () => {
  it("places every UI command, and nothing that is not one", () => {
    expect(Object.keys(PARITY).toSorted()).toEqual(COMMANDS.map((c) => c.id).toSorted())
  })

  it("maps each to a command in the catalog, and display settings to a view.set field", () => {
    const catalog = new Set<string>(commandCatalog.map((c) => c.name))
    const fields = new Set(Object.keys(ViewSetSchema.fields))
    for (const [id, p] of Object.entries(PARITY)) {
      if ("chrome" in p) {
        expect(p.chrome.length, id).toBeGreaterThan(20)
        continue
      }
      expect(catalog.has(p.cmd), `${id} → ${p.cmd}`).toBe(true)
      if ("field" in p) expect(fields.has(p.field), `${id} → view.set ${p.field}`).toBe(true)
    }
  })

  it("leaves only app chrome to people", () => {
    const chrome = Object.entries(PARITY).flatMap(([id, p]) => ("chrome" in p ? [id] : []))
    expect(chrome.toSorted()).toEqual(
      ["app.palette", "app.theme", "app.dock", "demo.agent", "app.shortcuts"].toSorted(),
    )
  })

  it("names the same spots wherever a command takes a place on the part", () => {
    // results.probe could not take "weakest" while view.focus and selection.set could.
    for (const spot of VIEW_FOCUS_SPOTS) {
      const places = [
        [{ cmd: "view.focus", target: spot }, "target"],
        [{ cmd: "selection.set", target: spot }, "target"],
        [{ cmd: "results.probe", at: spot }, "at"],
      ] as const
      // The spot itself, not a face or set that happens to be called "weakest".
      for (const [command, field] of places)
        expect(
          Result.map(decodeCommand(command), (c) => (c as Record<string, unknown>)[field]),
          `${command.cmd} ${spot}`,
        ).toEqual(Result.succeed(spot))
    }
  })
})
