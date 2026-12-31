import { type Brand, Schema } from "effect"

/*
 * Study tabs: each tab is its own study session (docs/ARCHITECTURE.md, "Tabs"). The app shows one
 * tab at a time; agents list, open, switch and close them with the tab.* commands.
 *
 * The view is a zipper: the tabs before the shown one, the shown one, the tabs after it. So there
 * is always a tab, and exactly one is shown; no index can point past the end.
 */

/** A tab: "tab-1", "tab-2", ... Never reused within one app launch. */
export type TabId = string & Brand.Brand<"TabId">

export const TabIdSchema = Schema.String.check(
  Schema.isPattern(/^tab-[1-9][0-9]*$/, {
    message: 'Tab ids look like "tab-2". List them with tab.list.',
  }),
)
  .pipe(Schema.brand("TabId"))
  .annotate({ description: 'A tab id from tab.list, e.g. "tab-2".' })

/**
 * What a tab is doing: "running" while a run, sweep, import or open is in progress; "failed" when
 * its last run failed and nothing has changed since; otherwise "idle".
 */
export const TAB_STATES = ["idle", "running", "failed"] as const
export type TabState = (typeof TAB_STATES)[number]

/**
 * What a tab holds: "nothing" (never saved, unchanged, idle: the app shows the projects there),
 * a "study" someone keeps, or a "script"'s study, which running the script makes again.
 */
export const TAB_HOLDS = ["nothing", "study", "script"] as const

export const TabViewSchema = Schema.Struct({
  id: TabIdSchema,
  /** The study file's name, else the study's name, else "Untitled study". */
  title: Schema.String,
  /** The study file, when it has one: the tab's hover text. */
  file: Schema.NullOr(Schema.String),
  /** It has changes its file does not hold: a dot on the tab, and closing it asks first. */
  unsaved: Schema.Boolean,
  state: Schema.Literals(TAB_STATES),
  holds: Schema.Literals(TAB_HOLDS),
}).annotate({ identifier: "TabView" })
export type TabView = typeof TabViewSchema.Type

export const TabsViewSchema = Schema.Struct({
  before: Schema.Array(TabViewSchema),
  shown: TabViewSchema,
  after: Schema.Array(TabViewSchema),
  /** A closed tab can be reopened (tab.reopen). */
  canReopen: Schema.Boolean,
}).annotate({ identifier: "TabsView" })
export type TabsView = typeof TabsViewSchema.Type

/** Every tab, left to right. */
export const tabsInOrder = (view: TabsView): readonly TabView[] => [
  ...view.before,
  view.shown,
  ...view.after,
]
