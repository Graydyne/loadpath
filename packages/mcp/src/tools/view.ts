import { mcpCategory } from "@loadpath/contracts"
import { formatSelectionShown, formatViewFocused, formatViewSet } from "@loadpath/text"
import { Result } from "effect"
import { CLIP_PROPERTY, FORMAT_PROPERTY, reword, commandArgsSchema } from "../schemas.ts"

/** view_set's fields that results_render describes. */
const RENDER_SHARED = {
  ...Object.fromEntries(
    ["stress", "deformed", "undeformed", "range", "fos", "isolate", "clip", "compare"].map((k) => [
      k,
      null,
    ]),
  ),
  plot: '"error": where the mesh is too coarse; null: none.',
  meshQuality: "Colour the mesh by element quality (mesh.generate makes it).",
  probes: "[] clears the probe markers.",
}
import {
  type ToolDef,
  annotations,
  failure,
  failureAs,
  json,
  run,
  splitFormat,
  text,
} from "../tool.ts"

/*
 * The user's screen: show them a spot (view.focus) and set how the results are drawn (view.set),
 * as the app's own "Show weakest spot" and view menu do.
 */

/**
 * The target, compactly: the full selector schema is geometry_query's (about 3.5k characters),
 * and the session decodes the target exactly, naming what is wrong, so it is not repeated here.
 */
const TARGET = {
  anyOf: [{ type: "string" }, { type: "object" }],
  description:
    '"weakest" (the verdict\'s place), "max" (the trusted peak stress), an item id ("load-1"), or a selector as geometry_query takes it ("hole1", {"faces": [...]}).',
}
const targetArgs = (name: "view.focus" | "selection.set") =>
  commandArgsSchema(name, { target: TARGET, format: FORMAT_PROPERTY }, ["target"])

const viewFocus: ToolDef = {
  name: "view_focus",
  sends: ["view.focus"],
  description:
    "Show the user a spot in their Loadpath app (the camera eases there and your cursor points at it), or turn it to a standard view. Use it when you tell the user where to look. If the user just moved the camera it stays put and the reply says so; with no app open nothing moves. Changes nothing in the study.",
  inputSchema: targetArgs("view.focus"),
  annotations: annotations("Show the user a spot", mcpCategory("view.focus")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const shown = await run(ctx, "view.focus", split.success.rest)
    if (Result.isFailure(shown)) return failureAs(format, shown.failure)
    return format === "json" ? json(shown.success) : text(formatViewFocused(shown.success))
  },
}

const viewSet: ToolDef = {
  name: "view_set",
  sends: ["view.set"],
  description:
    "Set how the user's Loadpath app draws results, as its menus do. Fields left out stay as they are; null turns one off. stress, deformed, undeformed, range, fos, isolate, clip and compare mean what they do in results_render. With no app open the reply says nothing changed. Changes nothing in the study.",
  inputSchema: reword(
    commandArgsSchema("view.set", { clip: CLIP_PROPERTY, format: FORMAT_PROPERTY }),
    RENDER_SHARED,
  ),
  annotations: annotations("Set the results view", mcpCategory("view.set")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const set = await run(ctx, "view.set", split.success.rest)
    if (Result.isFailure(set)) return failureAs(format, set.failure)
    return format === "json" ? json(set.success) : text(formatViewSet(set.success))
  },
}

const selectionSet: ToolDef = {
  name: "selection_set",
  sends: ["selection.set"],
  description:
    'Select faces in the user\'s Loadpath app, as if they had picked them, so you can say "the selected faces": a selector ("hole1", a query), an item id or "weakest". An editor they open next starts from them. With no app open the reply says nothing was selected. Changes nothing in the study.',
  inputSchema: {
    ...targetArgs("selection.set"),
    required: ["target"],
  },
  annotations: annotations("Select faces in the app", mcpCategory("selection.set")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const shown = await run(ctx, "selection.set", split.success.rest)
    if (Result.isFailure(shown)) return failureAs(format, shown.failure)
    return format === "json" ? json(shown.success) : text(formatSelectionShown(shown.success))
  },
}

export const viewTools: readonly ToolDef[] = [viewFocus, viewSet, selectionSet]
