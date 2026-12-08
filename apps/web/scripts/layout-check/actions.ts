// The user actions the layout check replays, in order (each starts from the state the previous
// one left). Every action names its own controls: the one the user just used and the one they go
// for next. The check fails when any of them moves more than LIMITS.ownMovePx during the action, or
// is never found, or when the action's CLS goes over LIMITS.cls (verdict.ts).
import { css, type Locator, type Name, role, text } from "./locator.ts"

export type Step =
  | { readonly kind: "click"; readonly target: Locator; readonly button: "left" | "right" }
  | { readonly kind: "fill"; readonly target: Locator; readonly text: string }
  /** A key chord; `Mod` is Meta on macOS, Control elsewhere. */
  | { readonly kind: "press"; readonly key: string }
  | { readonly kind: "type"; readonly text: string }
  /** Click the 3D viewport at a fraction of the canvas box (0..1), so it scales with the width. */
  | { readonly kind: "canvas"; readonly fx: number; readonly fy: number }
  | { readonly kind: "wait"; readonly ms: number }
  | { readonly kind: "waitFor"; readonly target: Locator; readonly timeoutMs: number }

type NonEmpty<T> = readonly [T, ...T[]]

export interface Action {
  readonly name: string
  readonly own: NonEmpty<Locator>
  readonly steps: NonEmpty<Step>
  /** Must be on screen when the action's window closes, or the action fails as a step problem. */
  readonly expect?: Locator
}

const click = (target: Locator): Step => ({ kind: "click", target, button: "left" })
const rightClick = (target: Locator): Step => ({ kind: "click", target, button: "right" })
const fill = (target: Locator, value: string): Step => ({ kind: "fill", target, text: value })
const press = (key: string): Step => ({ kind: "press", key })
const typeText = (value: string): Step => ({ kind: "type", text: value })
const canvas = (fx: number, fy: number): Step => ({ kind: "canvas", fx, fy })
const wait = (ms: number): Step => ({ kind: "wait", ms })
const waitFor = (target: Locator, timeoutMs: number): Step => ({
  kind: "waitFor",
  target,
  timeoutMs,
})
/** Wait for a menu entry to open, then click it. */
const pick = (item: Locator): Step[] => [waitFor(item, 3000), click(item)]

// ---------- controls ----------
const ok = role("button", "OK")
const cancel = role("button", "Cancel")
const footer = [ok, cancel] as const
const properties = role("complementary", "Properties")
const setupStep = (title: string) =>
  role(
    "button",
    /^(Choose|Change|Add|Edit|Set)$/,
    role("listitem", new RegExp(`(^| )${title}( |$)`)),
  )
/** Blocked ("Run study · 3 problems") and ready ("Run study") are the same control to the user. */
const runButton = role("button", /^Run study/, role("navigation", "Commands"))
const commandMenu = (name: string) => role("button", name, role("navigation", "Commands"))
const runPercent = text(/^\d+%$/, role("status", undefined, role("navigation", "Commands")))
const fitView = role("button", "Fit view", role("group", "View"))
const views = role("button", "Standard views", role("group", "View"))
const fixtureTypes = role("radiogroup", "Fixture type")
const loadTypes = role("radiogroup", "Load type")
const forceField = role("textbox", "Force", properties)
const faceChip = text(/^f\d+$/, properties)
const treeRow = (name: Name) => role("treeitem", name)
const treeToggle = (row: string) =>
  role("button", /^(Collapse|Expand)$/, treeRow(new RegExp(`^(Collapse|Expand) ${row}( |$)`)))
const menuItem = (name: RegExp) => role("menuitem", name)
const verdict = role("region", "Verdict")
const resultsMenu = commandMenu("Results")
const palette = role("combobox", undefined, role("dialog"))

// Points on the sample bracket's base plate and upright, as fractions of the canvas box.
const BASE_PLATE = [0.486, 0.696] as const
const UPRIGHT = [0.417, 0.439] as const

const plot = (name: string): Action => ({
  name: `result plot: ${name}`,
  own: [resultsMenu],
  // Plot entries are radio items: the menu stays open after a pick, so close it as a user would.
  steps: [click(resultsMenu), ...pick(menuItem(new RegExp(`^${name}`))), press("Escape")],
})
const loadType = (name: string): Action => ({
  name: `load type: ${name}`,
  own: [loadTypes, ...footer],
  steps: [click(role("radio", name, loadTypes))],
})
const menuOpenClose = (name: string, trigger: Locator): Action[] => [
  { name: `menu open: ${name}`, own: [trigger], steps: [click(trigger)], expect: role("menu") },
  { name: `menu close: ${name}`, own: [trigger], steps: [press("Escape")] },
]

/**
 * The empty state's sample link: "or open the sample " and the default sample's title (contracts
 * SAMPLES). Plain node cannot load contracts here; apps/web/test/commands.test.ts keeps them equal.
 */
export const SAMPLE_LINK_TEXT = "or open the sample robot arm link"
const SAMPLE_LINK = role("button", SAMPLE_LINK_TEXT)

/** On screen once the app has booted into its empty state; the run starts when it appears. */
export const READY = SAMPLE_LINK
/** On screen until the session answers; a click before that is dropped. */
export const CONNECTING = text(/^(Connecting|Reconnecting)…$/)

export const ACTIONS: readonly Action[] = [
  // ---------- open the sample ----------
  {
    name: "open the sample",
    own: [setupStep("Material")],
    steps: [click(SAMPLE_LINK), waitFor(setupStep("Material"), 30000)],
  },

  // ---------- material ----------
  {
    name: "setup: open Material",
    own: footer,
    steps: [click(setupStep("Material"))],
    expect: role("tab", "Library"),
  },
  {
    name: "material: pick a steel",
    own: footer,
    steps: [click(role("option", /^Steel /))],
  },
  {
    name: "material: Custom tab",
    own: [...footer, role("tab", "Library")],
    steps: [click(role("tab", "Custom"))],
  },
  {
    name: "material: Library tab",
    own: [...footer, role("tab", "Custom")],
    steps: [click(role("tab", "Library"))],
  },
  {
    name: "material: OK",
    own: [ok, setupStep("Fixtures")],
    steps: [click(ok)],
    expect: role("listitem", /Material.*Steel /),
  },

  // ---------- fixture ----------
  {
    name: "setup: add Fixtures",
    own: footer,
    steps: [click(setupStep("Fixtures"))],
    expect: fixtureTypes,
  },
  {
    name: "fixture: type Roller/Slider",
    own: [fixtureTypes, ok],
    steps: [click(role("radio", "Roller/Slider", fixtureTypes))],
  },
  {
    name: "fixture: type Fixed Geometry",
    own: [fixtureTypes, ok],
    steps: [click(role("radio", "Fixed Geometry", fixtureTypes))],
  },
  {
    // The face list grows by a chip; OK below it must stay put.
    name: "fixture: pick a face in the viewport",
    own: footer,
    steps: [canvas(...BASE_PLATE), wait(400)],
    expect: faceChip,
  },
  {
    name: "fixture: remove a face chip",
    own: footer,
    // The chip's remove button has no accessible name.
    steps: [
      click(css('[data-slot="combobox-chip-remove"]', "a face chip's remove button", properties)),
    ],
  },
  { name: "fixture: OK", own: [ok, setupStep("External loads")], steps: [click(ok)] },

  // ---------- load ----------
  {
    name: "setup: add External loads",
    own: footer,
    steps: [click(setupStep("External loads"))],
    expect: loadTypes,
  },
  loadType("Pressure"),
  loadType("Gravity"),
  loadType("Bearing Load"),
  loadType("Remote Load"),
  loadType("Force"),
  {
    name: "force: value without a unit",
    own: footer,
    steps: [fill(forceField, "1250"), press("Tab")],
  },
  {
    name: "force: value with a unit",
    own: footer,
    steps: [fill(forceField, "1.5 kN"), press("Tab")],
  },
  {
    // The last setup step: Run study is what the user goes for next.
    name: "force: OK (setup complete)",
    own: [ok, runButton],
    steps: [click(ok)],
    expect: role("button", "Run study", role("navigation", "Commands")),
  },

  // ---------- menus ----------
  ...menuOpenClose("Fixtures", commandMenu("Fixtures")),
  ...menuOpenClose("External Loads", commandMenu("External Loads")),
  ...menuOpenClose("Mesh", commandMenu("Mesh")),
  ...menuOpenClose("File", role("button", "File")),
  ...menuOpenClose("Standard views", views),
  {
    name: "setup check popover open",
    own: [commandMenu("Ready"), runButton],
    steps: [click(commandMenu("Ready"))],
  },
  {
    name: "setup check popover close",
    own: [commandMenu("Ready"), runButton],
    steps: [press("Escape")],
  },

  // ---------- tree ----------
  {
    name: "tree: right-click Fixed-1",
    own: [treeRow(/^Fixed-1\b/)],
    steps: [rightClick(treeRow(/^Fixed-1\b/))],
    expect: menuItem(/^Edit/),
  },
  {
    name: "context menu: Edit",
    own: footer,
    steps: [click(menuItem(/^Edit/))],
    expect: fixtureTypes,
  },
  { name: "fixture edit: Cancel", own: [cancel, treeRow(/^Fixed-1\b/)], steps: [click(cancel)] },
  {
    name: "tree: collapse Fixtures",
    own: [treeToggle("Fixtures")],
    steps: [click(treeToggle("Fixtures"))],
  },
  {
    name: "tree: expand Fixtures",
    own: [treeToggle("Fixtures")],
    steps: [click(treeToggle("Fixtures"))],
  },
  {
    name: "tree: collapse study",
    own: [treeToggle("Static study")],
    steps: [click(treeToggle("Static study"))],
  },
  {
    name: "tree: expand study",
    own: [treeToggle("Static study")],
    steps: [click(treeToggle("Static study"))],
  },
  {
    name: "tree: hide",
    own: [role("button", /^(Hide|Show) study tree$/)],
    steps: [click(role("button", "Hide study tree"))],
  },
  {
    name: "tree: show",
    own: [role("button", /^(Hide|Show) study tree$/)],
    steps: [click(role("button", "Show study tree"))],
  },
  {
    name: "add a roller from the Fixtures menu",
    own: footer,
    steps: [click(commandMenu("Fixtures")), ...pick(menuItem(/^Roller\/Slider/))],
    expect: fixtureTypes,
  },
  {
    name: "roller: pick a face",
    own: footer,
    steps: [canvas(...BASE_PLATE), wait(400)],
    expect: faceChip,
  },
  { name: "roller: OK", own: [ok], steps: [click(ok)], expect: treeRow(/^Roller\/Slider/) },
  {
    name: "tree: right-click the roller",
    own: [treeRow(/^Roller\/Slider/)],
    steps: [rightClick(treeRow(/^Roller\/Slider/))],
    expect: menuItem(/^Delete/),
  },
  {
    name: "context menu: Delete",
    own: [treeRow(/^Fixed-1\b/)],
    steps: [click(menuItem(/^Delete/))],
  },
  {
    name: "undo (restores the roller)",
    own: [role("button", "Undo"), role("button", "Redo")],
    steps: [press("Mod+z")],
    expect: treeRow(/^Roller\/Slider/),
  },
  {
    name: "redo (deletes the roller)",
    own: [role("button", "Undo"), role("button", "Redo")],
    steps: [press("Mod+Shift+z")],
  },

  // ---------- palette ----------
  { name: "palette open", own: [palette], steps: [press("Mod+k")], expect: palette },
  { name: "palette type a query", own: [palette], steps: [typeText("stress")] },
  { name: "palette close", own: [role("button", /^Search/)], steps: [press("Escape")] },

  // ---------- run ----------
  {
    // Percent while it runs; Fit view and Views when the results arrive.
    name: "run study (progress to results)",
    own: [runPercent, fitView, views],
    steps: [
      click(role("button", "Run study", role("navigation", "Commands"))),
      waitFor(verdict, 60000),
    ],
    expect: verdict,
  },

  // ---------- results ----------
  plot("Displacement"),
  plot("Factor of Safety"),
  plot("Stress"),
  {
    name: "toggle Deformed on",
    own: [role("button", "Deformed")],
    steps: [click(role("button", "Deformed"))],
  },
  {
    name: "toggle Animate on",
    own: [role("button", "Animate")],
    steps: [click(role("button", "Animate")), wait(1200)],
  },
  {
    name: "toggle Animate off",
    own: [role("button", "Animate")],
    steps: [click(role("button", "Animate"))],
  },
  {
    name: "toggle Deformed off",
    own: [role("button", "Deformed")],
    steps: [click(role("button", "Deformed"))],
  },
  {
    name: "probe two points",
    own: [role("button", "Probe")],
    steps: [
      click(role("button", "Probe")),
      wait(200),
      canvas(...UPRIGHT),
      wait(300),
      canvas(...BASE_PLATE),
    ],
  },
  {
    name: "clear probes",
    own: [resultsMenu],
    steps: [click(resultsMenu), ...pick(menuItem(/^Clear probes/))],
  },
  {
    name: "verdict details expand",
    own: [role("button", /^Trusted/, verdict)],
    steps: [click(role("button", /^Trusted/, verdict))],
  },
  {
    name: "verdict details collapse",
    own: [role("button", /^Trusted/, verdict)],
    steps: [click(role("button", /^Trusted/, verdict))],
  },

  // ---------- activity, theme ----------
  {
    name: "activity open",
    own: [role("button", "Activity")],
    steps: [click(role("button", "Activity"))],
  },
  {
    name: "activity close",
    own: [role("button", "Close activity")],
    steps: [click(role("button", "Close activity"))],
    expect: role("button", "Activity"),
  },
  {
    name: "theme toggle",
    own: [role("button", /^(Light|Dark) theme$/)],
    steps: [click(role("button", /^(Light|Dark) theme$/))],
  },
  {
    name: "theme toggle back",
    own: [role("button", /^(Light|Dark) theme$/)],
    steps: [click(role("button", /^(Light|Dark) theme$/))],
  },

  // ---------- report ----------
  {
    name: "open report",
    own: [role("button", "Study")],
    steps: [click(role("button", "Open report", verdict)), waitFor(role("button", "Study"), 20000)],
  },
  {
    name: "back to the study",
    own: [role("button", "Open report", verdict)],
    steps: [click(role("button", "Study")), waitFor(verdict, 15000)],
  },
]
