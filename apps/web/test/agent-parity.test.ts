import { describe, expect, it } from "vitest"
import {
  type CommandName,
  type FaceId,
  type Problem,
  SetupCommandSchema,
  VIEW_FOCUS_SPOTS,
  ViewSetSchema,
  SAMPLE_NAMES,
  type SampleName,
  commandCatalog,
  decodeCommand,
} from "@loadpath/contracts"
import { Result } from "effect"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { COMMAND_SPECS, type CommandId } from "../src/lib/commands"
import { draftScene } from "../src/lib/draft-preview"
import { motionPreviewProps } from "../src/lib/motion-preview"
import { useUi } from "../src/state/ui-store"
import { freeMotionSentence } from "@loadpath/viewport"
import { geometryNames, type ItemView, itemView } from "../src/lib/study-view"
import { bulkDelete, bulkEdit, sharedFields } from "../src/lib/shared-fields"
import { type UpdateAction, updatePill } from "../src/lib/update-pill"
import { checkRow } from "../src/lib/update-check"
import { partSizeReadings, problemFix } from "../src/lib/problems"
import { type BoltEdit, boltFields } from "../src/lib/kinds/connectors"
import { changedOnly } from "../src/lib/edit-command"
import { THERMAL_KINDS, type ThermalKind } from "@loadpath/contracts"
import { type OfferedType, STUDY_TYPES } from "../src/lib/analysis-kinds"
import { THERMAL_UI, thermalCommand, thermalFieldValues } from "../src/lib/kinds/thermals"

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

const SAMPLE_PARITY = Object.fromEntries(
  SAMPLE_NAMES.map((name) => [`geometry.sample.${name}`, { cmd: "study.sample" }]),
) as Record<`geometry.sample.${SampleName}`, Parity>

// One command per heat boundary (Thermal Loads), each a thermal.add of its kind.
const THERMAL_PARITY = Object.fromEntries(
  THERMAL_KINDS.map((kind) => [`thermal.${kind}`, { cmd: "thermal.add" }]),
) as Record<`thermal.${ThermalKind}`, Parity>

// The study type menu: study.set {analysis: {type}}.
const STUDY_TYPE_PARITY = Object.fromEntries(
  STUDY_TYPES.map((t) => [`study.type.${t.type}`, { cmd: "study.set" }]),
) as Record<`study.type.${OfferedType}`, Parity>

const PARITY: Readonly<Record<CommandId, Parity>> = {
  "geometry.open": { cmd: "geometry.import" },
  // One command per bundled sample (File › Open sample), each study.sample with its name.
  ...SAMPLE_PARITY,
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
  "load.temperature": LOADS,
  "load.advisor": { cmd: "study.check" },
  ...THERMAL_PARITY,
  ...STUDY_TYPE_PARITY,
  "mesh.settings": { cmd: "mesh.set" },
  "mesh.control": { cmd: "mesh.refine" },
  "view.mesh": { cmd: "view.set", field: "meshView" },
  "view.meshQuality": { cmd: "view.set", field: "meshQuality" },
  "mesh.generate": { cmd: "mesh.generate" },
  "study.run": { cmd: "study.run" },
  "study.converge": { cmd: "study.converge" },
  // study.run {reimport: true}; study_run {reimport: true} is the agent's one call.
  "study.reimportRun": { cmd: "study.run" },
  "study.follow": { cmd: "study.follow" },
  // The title bar's Stop and the Run control's square send it too; study_cancel is the agent's.
  "run.cancel": { cmd: "study.cancel" },
  "run.problems": { cmd: "study.check" },
  "plot.stress": { cmd: "view.set", field: "plot" },
  "plot.temperature": { cmd: "view.set", field: "plot" },
  "plot.heatFlux": { cmd: "view.set", field: "plot" },
  "plot.displacement": { cmd: "view.set", field: "plot" },
  "plot.fos": { cmd: "view.set", field: "plot" },
  "plot.error": { cmd: "view.set", field: "plot" },
  "plot.plastic-strain": { cmd: "view.set", field: "plot" },
  "plot.stress-element": { cmd: "view.set", field: "stress" },
  "plot.p1": { cmd: "view.set", field: "plot" },
  "plot.p3": { cmd: "view.set", field: "plot" },
  "plot.damage": { cmd: "view.set", field: "plot" },
  "plot.fos-below": { cmd: "view.set", field: "fos" },
  "results.deformed": { cmd: "view.set", field: "deformed" },
  // view.set deformed: "auto", or a factor (1 is the true scale).
  "results.deformAuto": { cmd: "view.set", field: "deformed" },
  "results.deformTrue": { cmd: "view.set", field: "deformed" },
  "results.undeformed": { cmd: "view.set", field: "undeformed" },
  "results.isolate": { cmd: "view.set", field: "isolate" },
  "results.rangeAuto": { cmd: "view.set", field: "range" },
  "results.rangeLimit": { cmd: "view.set", field: "range" },
  "results.animate": { cmd: "view.set", field: "animate" },
  // results.probe with pin: true puts the same marker up.
  "results.probe": { cmd: "results.probe" },
  "results.clearProbes": { cmd: "view.set", field: "probes" },
  "results.section": { cmd: "view.set", field: "clip" },
  "results.sectionWeakest": { cmd: "view.set", field: "clip" },
  "results.sectionFace": { cmd: "view.set", field: "clip" },
  "results.compare": { cmd: "view.set", field: "compare" },
  "results.list": { cmd: "results.list" },
  "results.rainbow": { cmd: "view.set", field: "colormap" },
  "results.turbo": { cmd: "view.set", field: "colormap" },
  "results.banded": { cmd: "view.set", field: "banded" },
  "report.open": { cmd: "report.export" },
  "report.export": { cmd: "report.export" },
  "share.viewer": { cmd: "results.export" },
  "share.vtu": { cmd: "results.export" },
  "share.gif": { cmd: "results.export" },
  // The panel lists the notes and sends markup.add, reply, resolve, reject and reopen.
  "review.notes": { cmd: "markup.list" },
  "study.save": { cmd: "study.save" },
  "study.copy": { cmd: "study.copy" },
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
  // view.focus {look: "normal"}, {target} and view.turn "previous" (a view.focus turn).
  "view.normal": VIEW,
  "view.zoomSelection": VIEW,
  "view.previous": VIEW,
  "view.up.z": { cmd: "study.set" },
  "view.up.y": { cmd: "study.set" },
  "view.menu": {
    chrome:
      "Opens the right-click menu from the keyboard; each of its rows is a command placed here.",
  },
  "view.edges": { cmd: "view.set", field: "edges" },
  "app.theme": { chrome: "The person's own light or dark preference, kept in their browser." },
  "view.nav.middleRotate": {
    chrome: "How the person's own mouse moves the view, kept in their browser.",
  },
  "view.nav.middlePan": {
    chrome: "How the person's own mouse moves the view, kept in their browser.",
  },
  "view.nav.rightRotate": {
    chrome: "How the person's own mouse moves the view, kept in their browser.",
  },
  "view.zoomCentre": { chrome: "How the person's own wheel zooms, kept in their browser." },
  "app.dock": { chrome: "Shows or hides the activity panel, which already lists what agents did." },
  "agents.pause": { cmd: "agents.pause" },
  // Settings' Choose… sends standards.use; only a person may, so an agent cannot pick its rules.
  "app.settings": { cmd: "standards.use" },
  // A person's answer to an agent's proposal: the commands exist, and only a person may send them.
  "proposal.accept": { cmd: "proposal.accept" },
  "proposal.reject": { cmd: "proposal.reject" },
  "demo.agent": { chrome: "Plays the scripted agent session of the in-browser demo." },
  "app.shortcuts": { chrome: "Lists the keyboard shortcuts, which only a person types." },
  // Check for Updates: an agent reads what it would find with app.update, the running version and
  // whether a newer one is on offer (the app checks by itself every few hours). It never downloads
  // or installs one: those stay the person's choices (UPDATE_PARITY below, and the test there).
  "app.checkUpdates": { cmd: "app.update" },
  // Study tabs: an agent opens, shows, closes and reopens them with the same commands.
  "tab.new": { cmd: "tab.open" },
  "tab.close": { cmd: "tab.close" },
  "tab.reopen": { cmd: "tab.reopen" },
  "tab.next": { cmd: "tab.switch" },
  "tab.previous": { cmd: "tab.switch" },
  // The lobby lists project.list; its cards send project.open, rename, duplicate and delete.
  "app.projects": { cmd: "project.list" },
}

describe("agent parity", () => {
  it("places every UI command, and nothing that is not one", () => {
    expect(Object.keys(PARITY).toSorted()).toEqual(COMMAND_SPECS.map((c) => c.id).toSorted())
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
      [
        "app.palette",
        "app.theme",
        "app.dock",
        "demo.agent",
        "app.shortcuts",
        "view.nav.middleRotate",
        "view.nav.middlePan",
        "view.nav.rightRotate",
        "view.zoomCentre",
        "view.menu",
      ].toSorted(),
    )
  })

  it("names the same spots wherever a command takes a place on the part", () => {
    // results.probe could not take "weakest" while view.focus and selection.set could.
    for (const spot of VIEW_FOCUS_SPOTS) {
      const places = [
        [{ cmd: "view.focus", target: spot }, "target"],
        [{ cmd: "selection.set", target: spot }, "target"],
        [{ cmd: "results.probe", at: spot }, "at"],
        [{ cmd: "markup.add", text: "Check this.", on: spot }, "on"],
      ] as const
      // The spot itself, not a face or set that happens to be called "weakest".
      for (const [command, field] of places)
        expect(
          Result.map(decodeCommand(command), (c) => (c as Record<string, unknown>)[field]),
          `${command.cmd} ${spot}`,
        ).toEqual(Result.succeed(spot))
      // A section cuts through the same spots: view.set, results.render and results.list.
      const clip = { through: spot, normal: "+Z" }
      const sections = [
        [{ cmd: "view.set", clip }, "clip"],
        [{ cmd: "results.render", field: "vonMises", clip }, "clip"],
        [{ cmd: "results.list", section: clip }, "section"],
      ] as const
      for (const [command, field] of sections)
        expect(
          Result.map(
            decodeCommand(command),
            (c) => ((c as Record<string, unknown>)[field] as { through: unknown }).through,
          ),
          `${command.cmd} ${field} through ${spot}`,
        ).toEqual(Result.succeed(spot))
    }
  })
})

/*
 * The open panel's preview (its draft, drawn before OK) is no command of its own: an agent gets
 * the same picture by proposing the command (study.apply {propose: true}), whose ghosts the app
 * draws. Both are drawn from the command alone, so they show the same item.
 */
const drawnAs = (v: ItemView) => ({
  kind: v.kind,
  type: v.type,
  command: v.command,
  faces: v.faces.toSorted(),
  direction: v.direction,
})

describe("a person's draft and an agent's proposal of one command look the same", () => {
  const you = { kind: "human", name: "You" } as const

  it.each<[string, typeof SetupCommandSchema.Encoded, string]>([
    ["a fixture", { cmd: "support.add", kind: "fixed", target: "hole2" }, "hole2"],
    [
      "a force",
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "+X" },
      "hole3",
    ],
    // A direction taken from the part: the panel works it out on the shown part, the session on
    // its own; both draw the same arrow.
    [
      "a force normal to a face",
      {
        cmd: "load.add",
        kind: "force",
        target: "face.top",
        value: "500 N",
        direction: { normal: "face.top" },
      },
      "face.top",
    ],
    [
      "a force along a hole's axis, reversed",
      {
        cmd: "load.add",
        kind: "force",
        target: "hole3",
        value: "500 N",
        direction: { along: "hole3", reverse: true },
      },
      "hole3",
    ],
    ["a mesh control", { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" }, "hole1"],
  ])("%s", async (_, command, on) => {
    const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const c of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
    ] as const)
      await client.execute(c, you)
    const before = await client.snapshot()
    if (!before.ok) throw new Error(before.error.message)
    const faces = (geometryNames(before.snapshot).find((n) => n.name === on)?.faces ??
      []) as FaceId[]
    const draft = draftScene(before.snapshot, { command, faces })
    const mine = [
      ...(draft?.supports ?? []),
      ...(draft?.loads ?? []),
      ...(draft?.refinements ?? []),
    ]

    await client.execute(
      { cmd: "study.apply", commands: [command], propose: true },
      { kind: "agent", name: "Claude" },
    )
    const after = await client.snapshot()
    if (!after.ok) throw new Error(after.error.message)
    const proposed = (after.snapshot.proposal?.items ?? []).flatMap((i) => {
      const v = itemView(i)
      return v === null ? [] : [v]
    })
    expect(mine.map(drawnAs)).toEqual(proposed.map(drawnAs))
  })
})

/*
 * Hovering an under-held problem draws how the part would move. It is no command of its own: an
 * agent reads the same motions from study.check and sees the same picture in results.render
 * {field: "setup"}, whose note says it in the row's words.
 */
describe("a person's free-motion picture and an agent's check say the same", () => {
  it("draws the motions study.check gives, in the words the setup render prints", async () => {
    const you = { kind: "human", name: "You" } as const
    const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const c of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "pinned", target: "hole1" },
    ] as const)
      await client.execute(c, you)
    const checked = await client.execute({ cmd: "study.check" }, you)
    if (!checked.ok) throw new Error(checked.error.message)
    const problems = (checked.value as { problems: readonly Problem[] }).problems
    const under = problems.find((p) => p.code === "UnderConstrained")
    if (under === undefined) throw new Error("one pinned hole should leave the part free")
    const row = motionPreviewProps(under)
    row.onPointerEnter?.()
    expect(useUi.getState().motions).toEqual(under.motions)
    expect(freeMotionSentence(useUi.getState().motions ?? [])).toBe("Free to turn about Z.")
    row.onPointerLeave?.()
    expect(useUi.getState().motions).toBeNull()
  })
})

/*
 * Several tree items edited, suppressed or deleted at once: the app sends one study.apply, the
 * command an agent sends through study_apply (MCP) or `loadpath apply` (CLI). Both are one change
 * and one undo step, and the agent can read back what one undo would take (snapshot undoNext).
 */
describe("a person's bulk edit is the study.apply an agent sends", () => {
  it("decodes as a setup command and makes one undo step", async () => {
    const you = { kind: "human", name: "You" } as const
    const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    await client.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)
    for (const target of ["hole1", "hole3"])
      await client.execute(
        { cmd: "load.add", kind: "force", target, value: "500 N", direction: "-Z" },
        you,
      )
    const snap = await client.snapshot()
    if (!snap.ok) throw new Error(snap.error.message)
    const items = snap.snapshot.items.flatMap((i) => itemView(i) ?? [])
    const fields = sharedFields(items)
    const command = bulkEdit(items, { ...fields, suppressed: { kind: "same", value: true } })
    if (command === null) throw new Error("a field was set")
    expect(Result.isSuccess(decodeCommand(command))).toBe(true)
    expect(command.cmd).toBe("study.apply")
    // The agent's own call, word for word, as one step.
    const r = await client.execute(command, { kind: "agent", name: "Claude" })
    expect(r.ok).toBe(true)
    const after = await client.snapshot()
    if (!after.ok) throw new Error(after.error.message)
    expect(after.snapshot.undoNext?.length).toBe(items.length)
    expect(bulkDelete(items.map((i) => i.id))?.cmd).toBe("study.apply")
  })
})

/*
 * The app's own update, in the title bar. What the button shows, an agent reads with app.update
 * (the same state). Restart: an agent's app.update {restart: true} asks the person, whose button
 * then names the agent; only the person restarts, since a restart closes every tab they have open.
 * Installing, retrying, skipping and putting it off are the person's choices about their own copy
 * of the app, so an agent has no command for them. A Record over UpdateAction: a new action does
 * not compile until it is placed here.
 */
type UpdateParity =
  { readonly cmd: "app.update"; readonly restart: boolean } | { readonly person: string }

const UPDATE_PARITY: Readonly<Record<UpdateAction, UpdateParity>> = {
  restart: { cmd: "app.update", restart: true },
  install: { person: "Downloading a new version of the app is the person's choice to make." },
  skip: { person: "Which versions of the app to skip is the person's own preference." },
  later: { person: "Puts the button away for the person; an agent's request is answered by it." },
}

describe("an agent and the app's update", () => {
  it("reads what the title bar shows through app.update", () => {
    expect(commandCatalog.some((c) => c.name === "app.update")).toBe(true)
    // The button follows the very state app.update returns.
    const view = { running: "0.1.0", update: { state: "available", version: "0.2.0" } } as const
    expect(updatePill(view, null)?.title).toBe("Loadpath 0.2.0 is available.")
  })

  it("asks to restart with app.update, and leaves the rest to the person", () => {
    for (const [action, p] of Object.entries(UPDATE_PARITY)) {
      if ("person" in p) {
        expect(p.person.length, action).toBeGreaterThan(20)
        continue
      }
      expect(Result.isSuccess(decodeCommand({ cmd: p.cmd, restart: p.restart })), action).toBe(true)
    }
    const people = Object.entries(UPDATE_PARITY).flatMap(([a, p]) => ("person" in p ? [a] : []))
    expect(people.toSorted()).toEqual(["install", "later", "skip"])
  })

  it("reads what Check for Updates finds, and has no way to install it", () => {
    // The running version and the update on offer: the same view Settings' row is drawn from.
    const view = { running: "0.1.10", update: { state: "idle", checkedAt: null } } as const
    expect(checkRow(view, { state: "idle" }).text).toBe("Loadpath 0.1.10")
    const offered = { running: "0.1.10", update: { state: "available", version: "0.2.0" } } as const
    expect(checkRow(offered, { state: "idle" }).text).toBe("Loadpath 0.2.0 is available.")
    // app.update takes nothing but `restart`, which only asks the person.
    const appUpdate = commandCatalog.find((c) => c.name === "app.update")
    const fields = (appUpdate?.jsonSchema["properties"] ?? {}) as Record<string, unknown>
    expect(Object.keys(fields).toSorted()).toEqual(["cmd", "restart"])
  })
})

/*
 * Spec 51: a unit slip's fix is one click for a person and one command for an agent. "Read as
 * millimetres" is the geometry.import with `units` study.check offers; "Use the corrected value"
 * and "Use the library material" are the material.assign it offers.
 */
describe("a person's unit-slip fix is the command study.check gives an agent", () => {
  const you = { kind: "human", name: "You" } as const

  const loaded = async () => {
    const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    await client.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)
    const result = await client.snapshot()
    if (!result.ok || result.snapshot.geometry.status !== "loaded") throw new Error("no part")
    return result.snapshot.geometry
  }

  it("applies the check's own command, decoded as an agent's", () => {
    const command = { cmd: "geometry.import", path: "l-bracket.step", units: "mm" } as const
    const fix = problemFix(
      {
        code: "SuspiciousPartSize",
        severity: "warning",
        message: "The part is 180 m across…",
        fix: "…",
        command,
      },
      { items: [] },
    )
    expect(fix).toEqual({ label: "Read as millimetres", kind: "apply", fix: command })
    expect(Result.isSuccess(decodeCommand(command))).toBe(true)
    const material = problemFix(
      {
        code: "SuspiciousMaterial",
        severity: "warning",
        message: "…",
        fix: "…",
        command: { cmd: "material.assign", material: "al-6061-t6" },
      },
      { items: [] },
    )
    expect(material?.label).toBe("Use the library material")
  })

  it("offers a Read as button for every unit that fits, each a geometry.import with units", async () => {
    const g = await loaded()
    // A part 0.5 mm across, in a file that says mm: centimetres, metres and inches all fit.
    const tiny = { ...g, bbox: { min: [0, 0, 0], max: [0.5, 0, 0] }, declaredUnit: "mm" } as const
    const problem: Problem = {
      code: "SuspiciousPartSize",
      severity: "warning",
      message: "The part is 0.5 mm across…",
      fix: "…",
    }
    const readings = partSizeReadings(problem, { geometry: tiny })
    expect(readings.map((r) => r.label)).toEqual([
      "Read as centimetres",
      "Read as metres",
      "Read as inches",
    ])
    for (const r of readings) {
      if (r.kind !== "apply") throw new Error(`${r.label} is not a command`)
      expect(r.fix).toMatchObject({ cmd: "geometry.import", path: g.path })
      expect(Result.isSuccess(decodeCommand(r.fix))).toBe(true)
    }
  })
})

/** The bolt edit as the panel's item.update, and what its OK sends (changedOnly). */
const boltUpdate = (e: BoltEdit) =>
  ({ cmd: "item.update", id: "connector-1", patch: boltFields(e) }) as const
const sent = (from: BoltEdit, to: BoltEdit) => changedOnly(boltUpdate(to), boltUpdate(from))

describe("the Connector panel", () => {
  const was: BoltEdit = { size: "M8", grade: "8.8", preload: "" }

  it("sends a bolt's edit as the item.update an agent would send, only what changed", () => {
    const command = sent(was, { ...was, size: "M6", preload: "10 kN" })
    expect(command).toEqual({
      cmd: "item.update",
      id: "connector-1",
      patch: { size: "M6", preload: "10 kN" },
    })
    expect(Result.isSuccess(decodeCommand(command))).toBe(true)
  })

  it("takes a preload out with a null, and sends nothing when nothing changed", () => {
    expect(sent({ ...was, preload: "10 kN" }, was)).toMatchObject({ patch: { preload: null } })
    expect(sent(was, was)).toBeNull()
  })
})

describe("a person's thermal panel is the thermal.add an agent sends", () => {
  it.each(THERMAL_KINDS)("%s: OK is exactly one thermal.add that decodes", (kind) => {
    const { command, reason } = thermalCommand({
      kind,
      values: thermalFieldValues(kind, null),
      target: "face.top",
      name: "",
      editing: null,
    })
    expect(reason).toBeNull()
    const decoded = decodeCommand(command)
    expect(Result.isSuccess(decoded), JSON.stringify(command)).toBe(true)
    expect(command).toMatchObject({ cmd: "thermal.add", kind, target: "face.top" })
  })

  it("sends heat power with no faces as power made in the whole part", () => {
    const { command } = thermalCommand({
      kind: "heatPower",
      values: thermalFieldValues("heatPower", null),
      target: null,
      name: "",
      editing: null,
    })
    expect(command).toEqual({ cmd: "thermal.add", kind: "heatPower", value: "10 W" })
    expect(Result.isSuccess(decodeCommand(command))).toBe(true)
  })

  it("refuses faces left empty where they are needed, and an emissivity over 1", () => {
    expect(THERMAL_UI.convection.faces).toBe("required")
    const empty = thermalCommand({
      kind: "convection",
      values: thermalFieldValues("convection", null),
      target: null,
      name: "",
      editing: null,
    })
    expect(empty.reason).toBe("Pick the faces it acts on.")
    const hot = thermalCommand({
      kind: "radiation",
      values: { ...thermalFieldValues("radiation", null), emissivity: "1.2" },
      target: "face.top",
      name: "",
      editing: null,
    })
    expect(hot.reason).toBe("Fix the values.")
  })

  it("edits an item as one item.update of what the panel holds", () => {
    const { command } = thermalCommand({
      kind: "temperature",
      values: { ...thermalFieldValues("temperature", null), value: "80 °C" },
      target: "face.top",
      name: "Heater",
      editing: "thermal-1",
    })
    expect(command).toEqual({
      cmd: "item.update",
      id: "thermal-1",
      patch: { target: "face.top", value: "80 °C", name: "Heater" },
    })
  })
})
