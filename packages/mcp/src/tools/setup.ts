import {
  commandText,
  type CommandName,
  type CommandOutput,
  type LoadpathError,
  type MutatingCommandName,
  type StudyApplied,
  type StudySnapshot,
  errorReply,
  MCP_CATEGORY,
  SETUP_COMMAND_NAMES,
  applyStepOf,
  isMutatingCommandName,
  isRecord,
  mcpCategory,
  loadpathError,
  repairSentence,
  withMessage,
} from "@loadpath/contracts"
import { Result } from "effect"
import { plural } from "@loadpath/text"
import {
  authorText,
  formatImported,
  formatProblems,
  formatQuery,
  formatRematch,
  formatSnapshot,
} from "@loadpath/text"
import {
  FORMAT_PROPERTY,
  commandArgsSchema,
  objectSchema,
  setupExamples,
  studyApplySchema,
} from "../schemas.ts"
import {
  type Args,
  type Format,
  type ToolContext,
  type ToolDef,
  type ToolReply,
  annotations,
  failure,
  failureAs,
  fileLink,
  json,
  run,
  snapshot,
  splitFormat,
  text,
  toolHint,
} from "../tool.ts"

/** Shared shape of "run one command, format its value". */
const single = async <K extends CommandName>(
  ctx: ToolContext,
  args: Args,
  cmd: K,
  render: (value: CommandOutput<K>, rest: Args) => Promise<ToolReply> | ToolReply,
): Promise<ToolReply> => {
  const split = splitFormat(args)
  if (Result.isFailure(split)) return failure(split.failure)
  const { format, rest } = split.success
  const outcome = await run(ctx, cmd, rest)
  if (Result.isFailure(outcome)) return failureAs(format, outcome.failure)
  return format === "json" ? json(outcome.success) : render(outcome.success, rest)
}

const geometryImport: ToolDef = {
  name: "geometry_import",
  sends: ["geometry.import"],
  description:
    "Load a STEP file (.step/.stp) as the study geometry and list what Loadpath found in it: size, holes and bosses with diameters and axes, and the named outermost planar faces (face.top, face.+X, ...). Re-importing a changed file keeps supports and loads by re-matching their faces, and reports anything it could not match. Paths are relative to the study folder or absolute. Linking a live SolidCraft part is not available yet; export STEP from SolidCraft instead.",
  inputSchema: commandArgsSchema("geometry.import"),
  annotations: annotations("Import geometry", mcpCategory("geometry.import")),
  run: (args, ctx) =>
    single(ctx, args, "geometry.import", async (imported) => {
      const snap = await snapshot(ctx)
      if (Result.isFailure(snap)) return failure(snap.failure)
      return text(formatImported(imported, snap.success))
    }),
}

const geometryHeal: ToolDef = {
  name: "geometry_heal",
  sends: ["geometry.heal"],
  description:
    "Opt-in healing when the import report lists gaps, slivers or tiny edges and meshing fails: writes <name>.healed.step next to the study and imports it (selections re-match), with before/after counts and volumes. Refused unless the result is watertight and within 1% of the volume.",
  inputSchema: commandArgsSchema("geometry.heal"),
  annotations: annotations("Heal geometry", mcpCategory("geometry.heal")),
  run: (args, ctx) =>
    single(ctx, args, "geometry.heal", async (healed) => {
      const snap = await snapshot(ctx)
      if (Result.isFailure(snap)) return failure(snap.failure)
      return text(
        [
          `Wrote ${healed.path}.`,
          repairSentence(healed.repair),
          formatImported(healed, snap.success),
        ].join("\n"),
      )
    }),
}

const geometryQuery: ToolDef = {
  name: "geometry_query",
  sends: ["geometry.query"],
  description:
    'Find faces, holes and bosses by name, ids or a query, and get their stable names (usable as targets), diameter, axis, normal, area and centroid. Omit target to list every derived feature and named set. Query fields combine: {"target": {"query": {"kind": "hole", "diameter": "6.5 mm ± 0.5 mm", "normal": "+Z"}}} finds holes whose axis is along Z; {"target": {"query": {"kind": "plane", "normal": "+Z", "near": [15, 20, 6], "count": 1}}} finds the upward face closest to a point. Read-only.',
  // The command's top-level "query" shorthand still works; advertising it would repeat the
  // whole query schema, so the tool shows the one form, target.
  inputSchema: commandArgsSchema("geometry.query", { format: FORMAT_PROPERTY }, ["query"]),
  annotations: annotations("Query geometry", mcpCategory("geometry.query")),
  run: (args, ctx) =>
    single(ctx, args, "geometry.query", (result, rest) =>
      text(formatQuery(result, rest["target"] === undefined && rest["query"] === undefined)),
    ),
}

// ---------------------------------------------------------------------------------------------
// study_apply: all-or-nothing batches of setup commands

/** A command object whose "cmd" names a setup (mutating) command; its fields are checked by the session. */
type SetupCommand = Readonly<Record<string, unknown>> & { readonly cmd: MutatingCommandName }

const isSetupCommand = (c: unknown): c is SetupCommand =>
  isRecord(c) && isMutatingCommandName(c["cmd"]) && c["cmd"] !== "geometry.import"

const parseApply = (
  args: Args,
  ctx: Pick<ToolContext, "toolFor">,
): Result.Result<
  { readonly commands: readonly SetupCommand[]; readonly dryRun: boolean },
  LoadpathError
> => {
  const { commands, dry_run: dryRun, format: _format, ...unknown } = args
  const extra = Object.keys(unknown)
  if (extra.length > 0) {
    return Result.fail(
      loadpathError(
        "InvalidArguments",
        `study_apply does not take ${extra.map((k) => `"${k}"`).join(", ")}.`,
        `Put the commands in "commands": {"commands": [${commandText({ cmd: "material.assign", material: "al-6061-t6" })}]}.`,
      ),
    )
  }
  if (!Array.isArray(commands) || commands.length === 0) {
    return Result.fail(
      loadpathError(
        "InvalidArguments",
        '"commands" must be a non-empty list of command objects.',
        `Example: {"commands": [${commandText({ cmd: "support.add", kind: "fixed", target: "hole1" })}]}.`,
      ),
    )
  }
  if (dryRun !== undefined && typeof dryRun !== "boolean") {
    return Result.fail(
      loadpathError(
        "InvalidArguments",
        '"dry_run" must be true or false.',
        'Use "dry_run": true or leave it out.',
      ),
    )
  }
  const setup: SetupCommand[] = []
  for (const [i, c] of commands.entries()) {
    if (isSetupCommand(c)) {
      setup.push(c)
      continue
    }
    const cmd: unknown = isRecord(c) ? c["cmd"] : undefined
    const which = typeof cmd === "string" ? `"${cmd}"` : "not a command object"
    const tool = typeof cmd === "string" ? toolHint(cmd, ctx) : ""
    return Result.fail(
      loadpathError(
        "NotASetupCommand",
        `commands[${i}] is ${which}, which study_apply does not take: it applies setup commands only. Nothing was run.`,
        `Setup commands: ${SETUP_COMMAND_NAMES.join(", ")}.${tool}`,
      ),
    )
  }
  return Result.succeed({
    commands: setup,
    dryRun: dryRun ?? false,
  })
}

const range = (from: number, to: number): string =>
  from === to ? `commands[${from}]` : `commands[${from}..${to}]`

const describeSteps = (value: StudyApplied): string[] =>
  value.applied.map((step, index) => {
    const items = step.created
      .map((id) => value.items.find((i) => i.id === id))
      .filter((i) => i !== undefined)
      .map((i) => `${i.id}: ${i.sentence}`)
    return items.length > 0 ? `  [${index}] ${items.join("; ")}` : `  [${index}] ${step.change}`
  })

const selectionsText = (value: StudyApplied): string[] =>
  value.selections.map((s) => `  set ${s.name} = ${s.members.map((m) => m.label).join(", ")}`)

/** Said when a change leaves results behind: an agent must not quote them as this setup's. */
const STALE_RESULTS =
  "Results: the last run no longer matches this setup. Run study_run again before quoting its numbers."

const studyApply: ToolDef = {
  name: "study_apply",
  sends: ["study.apply", ...SETUP_COMMAND_NAMES],
  description: `Apply setup commands (material, named sets, supports, loads, mesh, criteria, edits) in one all-or-nothing step: if any command fails, the ones already applied are undone and the reply names the failing commands[i], its error and the fix. Each applied command is recorded as yours in the study history. The reply says what each command did (with the faces a target resolved to and new item ids) and the study_check result, so a separate check is not needed. Values need units ("500 N", "5 kg", "2 MPa", "0.5 mm").
Supports: fixed (bolted, clamped or welded faces), pinned (a hole on a pin or bolt that lets it turn), sliding (a face resting on a flat surface). Loads: force (a total force spread over faces), pressure (normal to faces), bearing (a bolt or pin pulling or pushing on a hole: the side of the hole facing the load carries it), remote (a force applied at a point off the part), gravity (the part's own weight).
Examples:
${setupExamples()}
commands_describe gives any command's full fields and more examples.`,
  inputSchema: studyApplySchema(),
  annotations: annotations("Apply setup commands", MCP_CATEGORY.setup),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const parsed = parseApply(args, ctx)
    if (Result.isFailure(parsed)) return failureAs(split.success.format, parsed.failure)
    const { commands, dryRun } = parsed.success
    const format = split.success.format
    // The session folds the commands and commits once, or changes nothing.
    const value = await run(ctx, "study.apply", { commands, ...(dryRun ? { dryRun: true } : {}) })
    if (Result.isFailure(value)) return applyFailure(value.failure, commands.length, format)
    const applied = value.success
    if (format === "json") {
      return json({
        ok: true,
        dryRun,
        applied: applied.applied.map((s, index) => ({
          index,
          cmd: s.entry.cmd.cmd,
          sentence: s.change,
          created: s.created,
        })),
        problems: applied.problems,
      })
    }
    const lines = [
      `${dryRun ? "Dry run applied" : "Applied"} ${plural(applied.applied.length, "command")} as ${authorText(ctx.author)}:`,
      ...describeSteps(applied),
      ...selectionsText(applied),
      formatProblems(applied.problems),
    ]
    if (dryRun) lines.push("Dry run: all of it was undone again; the study is unchanged.")
    else {
      const snap = await snapshot(ctx)
      if (Result.isSuccess(snap) && snap.success.results?.stale === true) lines.push(STALE_RESULTS)
    }
    return text(lines.join("\n"))
  },
}

/** A refused study_apply: which command failed, that nothing changed, and what did not run. */
const applyFailure = (error: LoadpathError, count: number, format: Format): ToolReply => {
  const step = applyStepOf(error)
  if (step === null) return failureAs(format, error)
  const { index, cmd } = step
  const notRun = count - index - 1
  if (format === "json") {
    return {
      ...json({
        ok: false,
        failed: { index, cmd, error: errorReply(withMessage(error, step.message)) },
        rolledBack: true,
        undone: index,
        notRun: Array.from({ length: notRun }, (_, k) => index + 1 + k),
      }),
      isError: true,
    }
  }
  const undone =
    index === 0
      ? "Nothing was changed."
      : `${range(0, index - 1)} ${index === 1 ? "was" : "were"} undone, so the study is as it was before this call.`
  const notRunText = notRun > 0 ? ` ${range(index + 1, count - 1)} did not run.` : ""
  return failure(
    withMessage(error, step.message),
    `study_apply failed at commands[${index}] (${cmd}). ${undone}${notRunText}`,
  )
}

const studyCheck: ToolDef = {
  name: "study_check",
  sends: ["study.check"],
  description:
    "Run the pre-solve checks: missing geometry, material, supports or loads, an under-constrained or free part, targets that no longer resolve, suspicious magnitudes (likely unit mistakes), loads on supported faces. Returns each problem with its fix. study_run refuses while any error remains; study_apply already reports this check after every change. Read-only.",
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Check the study", mcpCategory("study.check")),
  run: (args, ctx) =>
    single(ctx, args, "study.check", (problems) => text(formatProblems(problems))),
}

const trimSnapshot = (snap: StudySnapshot): unknown => ({
  ...snap,
  geometry:
    snap.geometry.status === "loaded"
      ? {
          status: snap.geometry.status,
          path: snap.geometry.path,
          bbox: snap.geometry.bbox,
          bodies: snap.geometry.bodies,
          features: snap.geometry.features,
          faces: snap.geometry.faces.length,
        }
      : snap.geometry,
  results:
    snap.results === null
      ? null
      : {
          stale: snap.results.stale,
          finishedAt: snap.results.finishedAt,
          summary: snap.results.summary,
        },
})

const studySnapshot: ToolDef = {
  name: "study_snapshot",
  sends: [],
  description:
    "Show the current study as a compact tree: geometry, named sets, material, supports, loads and refinements (with item ids, the faces they resolved to, and who set up each one, human or agent), criteria, mesh, open problems, whether a run is in progress, the last verdict and the recent history. Call it first in a session bridged to the app, and whenever the user may have changed something. Read-only.",
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Show the study", "read"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const snap = await snapshot(ctx)
    if (Result.isFailure(snap)) return failureAs(split.success.format, snap.failure)
    return split.success.format === "json"
      ? json(trimSnapshot(snap.success))
      : text(formatSnapshot(snap.success))
  },
}

const historyUndo: ToolDef = {
  name: "history_undo",
  sends: ["history.undo", "history.redo"],
  description:
    'Undo the last study change(s), or redo with redo: true, as one step. "steps" moves that many changes; "to" moves through a history entry id (e.g. "h-4", from study_snapshot), inclusive. It undoes the newest changes whoever made them: in a session bridged to the app they can be the user\'s, so read study_snapshot first. The reply names each change undone and who made it. To fix one wrong value it is usually better to send item.update through study_apply.',
  inputSchema: objectSchema({
    steps: {
      type: "integer",
      minimum: 1,
      maximum: 50,
      description: "How many changes to undo (or redo). Default 1. Not with to.",
    },
    to: {
      type: "string",
      pattern: "^h-[1-9][0-9]*$",
      description:
        'A history entry id, e.g. "h-4": undo (or redo) every change up to and including it. Not with steps.',
    },
    redo: { type: "boolean", description: "true to redo instead of undo. Default false." },
  }),
  annotations: annotations("Undo", mcpCategory("history.undo")),
  run: async (args, ctx) => {
    const steps = args["steps"]
    const to = args["to"]
    const redo = args["redo"] ?? false
    if (
      (steps !== undefined &&
        (typeof steps !== "number" || !Number.isInteger(steps) || steps < 1)) ||
      (to !== undefined && typeof to !== "string") ||
      (steps !== undefined && to !== undefined) ||
      typeof redo !== "boolean"
    ) {
      return failure(
        loadpathError(
          "InvalidArguments",
          '"steps" must be a whole number of at least 1, "to" a history entry id such as "h-4" (not both), and "redo" true or false.',
          'Example: {"steps": 2}, {"to": "h-4"} or {"redo": true}.',
        ),
      )
    }
    const fields = {
      ...(steps === undefined ? {} : { steps }),
      ...(to === undefined ? {} : { to }),
    }
    const moved = await (redo ? run(ctx, "history.redo", fields) : run(ctx, "history.undo", fields))
    if (Result.isFailure(moved)) return failure(moved.failure)
    const { entries, canUndo, canRedo } = moved.success
    return text(
      [
        `${redo ? "Redid" : "Undid"}:`,
        ...entries.map((e) => `  ${e.id} ${e.sentence}`),
        `More undo available: ${canUndo ? "yes" : "no"}; redo available: ${canRedo ? "yes" : "no"}.`,
      ].join("\n"),
    )
  },
}

const studySave: ToolDef = {
  name: "study_save",
  sends: ["study.save"],
  description:
    "Save the study (geometry reference, named sets, material, supports, loads, mesh, criteria, history with authors) as a diffable *.loadpath.json file. Omit path to save over the file it was opened from. Results are not saved; `loadpath run` or study_run recomputes them. Overwrites an existing file.",
  inputSchema: commandArgsSchema("study.save"),
  annotations: annotations("Save the study", mcpCategory("study.save")),
  run: (args, ctx) =>
    single(ctx, args, "study.save", (saved) => ({
      content: [
        { type: "text", text: `Saved ${saved.path} (${saved.bytes} bytes).` },
        fileLink(saved.path),
      ],
    })),
}

const studyOpen: ToolDef = {
  name: "study_open",
  sends: ["study.open"],
  description:
    "Open a *.loadpath.json study: replaces the current study, reloads its geometry and re-matches its named sets, supports and loads, reporting anything that moved or was lost. Previous results are cleared; run again to get a verdict.",
  inputSchema: commandArgsSchema("study.open"),
  annotations: annotations("Open a study", mcpCategory("study.open")),
  run: (args, ctx) =>
    single(ctx, args, "study.open", async (opened) => {
      const snap = await snapshot(ctx)
      const lines = [`Opened ${opened.path}.`]
      if (opened.note !== undefined) lines.push(opened.note)
      if (Result.isSuccess(snap)) lines.push(formatSnapshot(snap.success))
      const rematch = formatRematch(opened.rematch)
      if (rematch !== null) lines.push(rematch)
      return text(lines.join("\n"))
    }),
}

export const setupTools: readonly ToolDef[] = [
  geometryImport,
  geometryHeal,
  geometryQuery,
  studyApply,
  studyCheck,
  studySnapshot,
  historyUndo,
  studySave,
  studyOpen,
]
