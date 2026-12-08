import { Schema } from "effect"
import { TabIdSchema } from "../tabs"

/*
 * Study tabs. Each tab is a study session of its own; these commands are answered by the
 * workspace that holds the tabs (session-core `makeWorkspace`), never by a study session, which
 * refuses them with NoTabs. Every one answers with the tabs as they are after it (TabsView).
 */

export const TabListSchema = Schema.Struct({ cmd: Schema.Literal("tab.list") })

export const TabOpenSchema = Schema.Struct({
  cmd: Schema.Literal("tab.open"),
  path: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description:
        "A study file or a STEP part to open in the new tab. Leave it out for an empty study. A study already open in a tab is shown instead.",
    }),
  ),
})

export const TabSwitchSchema = Schema.Struct({
  cmd: Schema.Literal("tab.switch"),
  tab: TabIdSchema,
})

export const TabCloseSchema = Schema.Struct({
  cmd: Schema.Literal("tab.close"),
  tab: TabIdSchema,
  discard: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true closes it even with unsaved changes or a run going (the run is cancelled). Ask the user first. Default false.",
    }),
  ),
})

export const TabReopenSchema = Schema.Struct({ cmd: Schema.Literal("tab.reopen") })

export const TabMoveSchema = Schema.Struct({
  cmd: Schema.Literal("tab.move"),
  tab: TabIdSchema,
  to: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
    description: "Its new place, 0 for the first.",
  }),
})

export const TAB_COMMANDS = [
  TabListSchema,
  TabOpenSchema,
  TabSwitchSchema,
  TabCloseSchema,
  TabReopenSchema,
  TabMoveSchema,
] as const

export type TabList = typeof TabListSchema.Type
export type TabOpen = typeof TabOpenSchema.Type
export type TabSwitch = typeof TabSwitchSchema.Type
export type TabClose = typeof TabCloseSchema.Type
export type TabReopen = typeof TabReopenSchema.Type
export type TabMove = typeof TabMoveSchema.Type
export type TabCommand = (typeof TAB_COMMANDS)[number]["Type"]

/** A command that is one of the tab.* commands. */
export const isTabCommand = Schema.is(Schema.Union(TAB_COMMANDS))
