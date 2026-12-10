import { type CommandName, commandText, loadpathError, quoteInput } from "@loadpath/contracts"
import { formatProjectMade, formatProjects, formatTabs, formatUpdate } from "@loadpath/text"
import { Result } from "effect"
import { type ToolDef, annotations, failure, run, text } from "../tool.ts"

/*
 * Study tabs and projects, one tool for the tab commands, the project commands the lobby sends
 * (all but project.delete, a person's) and the app's update: the arguments are the command
 * itself, so the session decodes each field with its own errors (as markups does). Only a session
 * bridged to the app lists it: headless, there is one study, no tabs, no projects and no app.
 */

const SENDS = [
  "tab.list",
  "tab.open",
  "tab.switch",
  "tab.close",
  "tab.reopen",
  "tab.move",
  "project.list",
  "project.open",
  "project.create",
  "project.rename",
  "project.duplicate",
  "app.update",
] as const satisfies readonly CommandName[]
type Sends = (typeof SENDS)[number]

const isSent = (cmd: unknown): cmd is Sends => SENDS.some((s) => s === cmd)

const tabs: ToolDef = {
  name: "tabs",
  sends: SENDS,
  description:
    "The app's study tabs, projects and update. cmd: tab.list, tab.open {path?}, tab.switch {tab}, tab.close {tab, discard?}, tab.reopen, tab.move {tab, to}, project.list {query?} (each with its last verdict), project.open {path}, project.create {step|sample, name?}, project.rename {path, name}, project.duplicate {path, name?}, app.update {restart?} (restart asks the user). Projects save themselves. Your commands go to the tab you last opened, created or switched to.",
  inputSchema: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] },
  // A closed tab comes back with tab.reopen, unsaved changes included.
  annotations: annotations("Study tabs and projects", "change"),
  run: async (args, ctx) => {
    const { cmd, ...fields } = args
    if (!isSent(cmd))
      return failure(
        loadpathError(
          "InvalidArguments",
          `"cmd" must be one of ${SENDS.join(", ")}, got ${quoteInput(cmd)}.`,
          `Send ${commandText({ cmd: "tab.list" })} to see the tabs.`,
        ),
      )
    if (cmd === "project.list") {
      const done = await run(ctx, cmd, fields)
      return Result.isFailure(done) ? failure(done.failure) : text(formatProjects(done.success))
    }
    if (cmd === "project.create" || cmd === "project.rename" || cmd === "project.duplicate") {
      const done = await run(ctx, cmd, fields)
      return Result.isFailure(done) ? failure(done.failure) : text(formatProjectMade(done.success))
    }
    if (cmd === "app.update") {
      const done = await run(ctx, cmd, fields)
      return Result.isFailure(done) ? failure(done.failure) : text(formatUpdate(done.success))
    }
    const done = await run(ctx, cmd, fields)
    return Result.isFailure(done) ? failure(done.failure) : text(formatTabs(done.success))
  },
}

export const tabTools: readonly ToolDef[] = [tabs]
