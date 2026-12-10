import { type CommandName, commandText, loadpathError, quoteInput } from "@loadpath/contracts"
import { formatMarkupChanged, formatMarkups } from "@loadpath/text"
import { Result } from "effect"
import { type ToolDef, annotations, failure, run, text } from "../tool.ts"

/*
 * Review notes, one tool for all six markup commands: the arguments are the command itself, so
 * the session decodes and refuses each field with its own errors (a reject without a reason, a
 * place that is not there). Its definition is kept short: the tool budget is nearly spent.
 */

const SENDS = [
  "markup.add",
  "markup.list",
  "markup.reply",
  "markup.resolve",
  "markup.reject",
  "markup.reopen",
] as const satisfies readonly CommandName[]
type Sends = (typeof SENDS)[number]

const isSent = (cmd: unknown): cmd is Sends => SENDS.some((s) => s === cmd)

const markups: ToolDef = {
  name: "markups",
  sends: SENDS,
  description:
    'Review notes beside the study. cmd: markup.add {text, on: selector|item id|"weakest"|[x,y,z]}, markup.list, markup.reply {id, text}, markup.resolve/reopen {id}, markup.reject {id, reason}.',
  inputSchema: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] },
  // A note is a new entry each time; nothing in the study changes.
  annotations: annotations("Review notes", "change"),
  run: async (args, ctx) => {
    const { cmd, ...fields } = args
    if (!isSent(cmd))
      return failure(
        loadpathError(
          "InvalidArguments",
          `"cmd" must be one of ${SENDS.join(", ")}, got ${quoteInput(cmd)}.`,
          `Send ${commandText({ cmd: "markup.list" })} to see the notes.`,
        ),
      )
    if (cmd === "markup.list") {
      const listed = await run(ctx, cmd, fields)
      return Result.isFailure(listed)
        ? failure(listed.failure)
        : text(formatMarkups(listed.success))
    }
    const changed = await run(ctx, cmd, fields)
    return Result.isFailure(changed)
      ? failure(changed.failure)
      : text(formatMarkupChanged(changed.success))
  },
}

export const markupTools: readonly ToolDef[] = [markups]
