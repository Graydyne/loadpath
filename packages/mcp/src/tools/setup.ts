import {
  ANALYSIS_TITLE,
  commandText,
  type CommandName,
  type CommandOutput,
  type LoadpathError,
  type MutatingCommandName,
  type ProposalId,
  type StudyApplied,
  type StudySnapshot,
  GeometrySnapshotSchema,
  ResultsSnapshotSchema,
  StudySnapshotSchema,
  errorReply,
  historyLabel,
  MCP_CATEGORY,
  SAMPLE_NAMES,
  SETUP_COMMAND_NAMES,
  applyStepOf,
  isMutatingCommandName,
  isRecord,
  mcpCategory,
  loadpathError,
  repairSentence,
  withMessage,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { plural } from "@loadpath/text"
import {
  authorText,
  formatChecked,
  formatImported,
  formatMaterialsFound,
  formatProblems,
  formatProposal,
  waitingSentence,
  formatQuery,
  formatRematch,
  formatSnapshot,
} from "@loadpath/text"
import {
  EXPECT_PROPERTY,
  FORMAT_PROPERTY,
  commandArgsSchema,
  objectSchema,
  setupExamples,
  studyApplySchema,
} from "../schemas.ts"
import { untilEvent } from "../jobs.ts"
import { jsonReply } from "../output.ts"
import {
  type Args,
  type Format,
  type ToolContext,
  type ToolDef,
  type ToolInputSchema,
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

/** geometry_import's `sample`: study.sample, for a sample part instead of a path. */
const SAMPLE_PROPERTY = {
  type: "string",
  enum: [...SAMPLE_NAMES],
  description: "Instead of path: open a bundled sample, copied into the study folder.",
}

/** The schema with `path` no longer required: `sample` stands in for it. */
const pathOrSample = (schema: ToolInputSchema): ToolInputSchema => {
  const { required: _, ...rest } = schema
  return rest
}

const openSample = (args: Args, ctx: ToolContext): Promise<ToolReply> => {
  const { sample, ...rest } = args
  return single(ctx, { ...rest, name: sample }, "study.sample", async (opened) => {
    const snap = await snapshot(ctx)
    if (Result.isFailure(snap)) return failure(snap.failure)
    const copied = opened.study === null ? opened.step : `${opened.step} and ${opened.study}`
    return text(
      [`Opened the sample ${opened.sample}: copied ${copied}.`, formatSnapshot(snap.success)].join(
        "\n",
      ),
    )
  })
}

const geometryImport: ToolDef = {
  name: "geometry_import",
  sends: ["geometry.import", "study.sample"],
  description:
    "Load a STEP file (.step/.stp) as the study geometry and list what Loadpath found in it: size, holes and bosses with diameters and axes, and the named outermost planar faces (face.top, face.+X, ...). Re-importing a changed file keeps supports and loads by re-matching their faces, and reports anything it could not match. Paths are relative to the study folder or absolute.",
  inputSchema: pathOrSample(
    commandArgsSchema("geometry.import", { sample: SAMPLE_PROPERTY, format: FORMAT_PROPERTY }),
  ),
  annotations: annotations("Import geometry", mcpCategory("geometry.import")),
  run: (args, ctx) =>
    args["sample"] !== undefined
      ? openSample(args, ctx)
      : single(ctx, args, "geometry.import", async (imported) => {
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

const materialSearch: ToolDef = {
  name: "material_search",
  sends: ["material.search"],
  description:
    'Find library materials by name, family or value ranges (a comparison or a band: "300 MPa ± 20 MPa"); all criteria must hold. Each match gives its material.assign id. Read-only.',
  inputSchema: commandArgsSchema("material.search"),
  annotations: annotations("Search materials", mcpCategory("material.search")),
  run: (args, ctx) =>
    single(ctx, args, "material.search", (found) => text(formatMaterialsFound(found))),
}

// ---------------------------------------------------------------------------------------------
// study_apply: all-or-nothing batches of setup commands

/** A command object whose "cmd" names a setup (mutating) command; its fields are checked by the session. */
type SetupCommand = Readonly<Record<string, unknown>> & { readonly cmd: MutatingCommandName }

const isSetupCommand = (c: unknown): c is SetupCommand =>
  isRecord(c) && isMutatingCommandName(c["cmd"]) && c["cmd"] !== "geometry.import"

const parseApply = (
  args: Args,
  ctx: Pick<ToolContext, "toolFor" | "appCommands">,
): Result.Result<
  {
    readonly commands: readonly SetupCommand[]
    readonly dryRun: boolean
    readonly propose: boolean
  },
  LoadpathError
> => {
  const { commands, dry_run: dryRun, propose, format: _format, ...unknown } = args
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
  for (const [name, value] of [
    ["dry_run", dryRun],
    ["propose", propose],
  ] as const) {
    if (value !== undefined && typeof value !== "boolean") {
      return Result.fail(
        loadpathError(
          "InvalidArguments",
          `"${name}" must be true or false.`,
          `Use "${name}": true or leave it out.`,
        ),
      )
    }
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
    dryRun: dryRun === true,
    propose: propose === true,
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
  description: `Apply setup commands (material, named sets, supports, loads, mesh, criteria, goal, edits) in one all-or-nothing step: if any command fails, none stay applied and the reply names the failing commands[i], its error and the fix. History records each as yours. The reply says what each command did (the faces a target resolved to, new item ids) and the study_check result; call study_check only to pass expect. Values need units ("500 N", "5 kg", "2 MPa", "0.5 mm").
Kinds of support.add and load.add, and when to use each: commands_describe {"name": "load.add"}.
Examples:
${setupExamples()}`,
  inputSchema: studyApplySchema(),
  annotations: annotations("Apply setup commands", MCP_CATEGORY.setup),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const parsed = parseApply(args, ctx)
    if (Result.isFailure(parsed)) return failureAs(split.success.format, parsed.failure)
    const { commands, dryRun, propose } = parsed.success
    const format = split.success.format
    if (propose) return proposeAndWait(ctx, commands, format)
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

/**
 * study_apply with propose: the session keeps the commands as a proposal the user sees on the
 * model, and this call waits (bounded, like a run) for their answer. A timed-out call says so;
 * the same call again attaches to the same proposal.
 */
const proposeAndWait = async (
  ctx: ToolContext,
  commands: readonly SetupCommand[],
  format: Format,
): Promise<ToolReply> => {
  let id: ProposalId | null = null
  const answered = untilEvent(
    ctx,
    (e) => e.type === "proposal.changed" && e.id === id && e.state !== "pending",
  )
  try {
    const value = await run(ctx, "study.apply", { commands, propose: true })
    if (Result.isFailure(value)) return applyFailure(value.failure, commands.length, format)
    id = value.success.proposal?.id ?? null
    const proposal = async () => {
      const snap = await snapshot(ctx)
      return Result.isSuccess(snap) && snap.success.proposal?.id === id
        ? snap.success.proposal
        : null
    }
    const now = await proposal()
    if (now?.status.state === "pending") {
      void ctx.progress(0, waitingSentence(now))
      await answered.ended
    }
    const p = (await proposal()) ?? now
    if (p === null) return failure(stale(id))
    if (format === "json")
      return json({
        ok: true,
        proposal: p,
        ...(p.status.state === "pending" ? { tellTheUser: waitingSentence(p) } : {}),
      })
    if (p.status.state === "pending")
      return text(
        `still waiting: ${formatProposal(p)} Then call study_apply again with the same commands and propose: true to keep waiting; it does not make a second proposal.`,
      )
    const lines =
      p.status.state === "accepted"
        ? [formatProposal(p), ...describeSteps(value.success), formatProblems(p.problems)]
        : [formatProposal(p)]
    return text(lines.join("\n"))
  } finally {
    answered.stop()
  }
}

const stale = (id: ProposalId | null): LoadpathError =>
  loadpathError(
    "ProposalStale",
    `Proposal ${id ?? "(none)"} is no longer the session's proposal.`,
    "Read study_snapshot, then propose again if it still applies.",
  )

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
    "Pre-solve checks (missing setup, under-held or free parts, unresolved targets, likely unit slips, loads on held faces) with fixes, then the setup in words. Before study_run, pass the user's facts as expect; each mismatch is an error. Read-only.",
  // expect is decoded by the command's own schema; its full form is in commands_describe.
  inputSchema: commandArgsSchema("study.check", {
    format: FORMAT_PROPERTY,
    expect: EXPECT_PROPERTY,
  }),
  annotations: annotations("Check the study", mcpCategory("study.check")),
  run: (args, ctx) => single(ctx, args, "study.check", (checked) => text(formatChecked(checked))),
}

const [noGeometry, detachedGeometry, loadedGeometry] = GeometrySnapshotSchema.members

/**
 * The study as study_snapshot answers it: the session's snapshot without what only a viewport
 * reads (tessellation, every face and edge, result fields and meshes). Faces are counted.
 */
const AgentSnapshotSchema = Schema.Struct({
  ...StudySnapshotSchema.fields,
  geometry: Schema.Union([
    noGeometry,
    detachedGeometry,
    Schema.Struct({
      ...loadedGeometry.mapFields(({ status, path, bbox, bodies, features }) => ({
        status,
        path,
        bbox,
        bodies,
        features,
      })).fields,
      faces: Schema.Finite,
    }),
  ]),
  results: Schema.NullOr(
    ResultsSnapshotSchema.mapFields((f) => ({
      stale: f.stale,
      finishedAt: f.finishedAt,
      summary: f.summary,
    })),
  ),
})
export const SNAPSHOT_JSON = jsonReply(AgentSnapshotSchema)

const trimSnapshot = (snap: StudySnapshot): typeof AgentSnapshotSchema.Type => ({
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
    "Show the current study as a compact tree: geometry, named sets, material, supports, loads and refinements (with item ids, the faces they resolved to, and who set up each one), criteria, design goal and candidates, mesh, open problems, a run in progress, the last verdict and recent history. Call it first in a session bridged to the app, and whenever the user may have changed something. Read-only.",
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Show the study", "read"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const snap = await snapshot(ctx)
    if (Result.isFailure(snap)) return failureAs(split.success.format, snap.failure)
    return SNAPSHOT_JSON.reply(trimSnapshot(snap.success), split.success.format, () =>
      formatSnapshot(snap.success),
    )
  },
}

const historyUndo: ToolDef = {
  name: "history_undo",
  sends: ["history.undo", "history.redo"],
  description:
    'Undo the last study change(s), or redo with redo: true, as one step. History entry ids for "to" are in study_snapshot. It undoes the newest changes whoever made them: in a session bridged to the app they can be the user\'s, so read study_snapshot first. The reply names each change undone and who made it. To fix one wrong value it is usually better to send item.update through study_apply.',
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
    const { entries, undoNext, redoNext } = moved.success
    return text(
      [
        `${redo ? "Redid" : "Undid"}:`,
        ...entries.map((e) => `  ${e.id} ${e.sentence}`),
        // The app's Undo and Redo menu items, word for word.
        `Next: ${historyLabel("undo", undoNext, ctx.author)}; ${historyLabel("redo", redoNext, ctx.author)}.`,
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

/**
 * study_open's `copy`: study.copy's own fields in a sentence instead of the 2k analysis schema;
 * the session decodes them and commands_describe gives the full form.
 */
const COPY_PROPERTY = {
  type: "object",
  description:
    'Instead, copy the open study to path and open the copy: {} or {"name": "…", "analysis": {"type": "modal"}}. Says what the new type dropped.',
}

const copyTo = (args: Args, copy: unknown, ctx: ToolContext): Promise<ToolReply> => {
  const { copy: _, ...rest } = args
  return single(ctx, { ...rest, ...(isRecord(copy) ? copy : {}) }, "study.copy", async (c) => {
    const snap = await snapshot(ctx)
    const lines = [
      `Copied to ${c.path} and opened it as "${c.name}", a ${ANALYSIS_TITLE[c.analysis].toLowerCase()} study. Kept: ${c.kept.join(", ") || "no items"}.`,
      ...(c.dropped.length === 0 ? [] : ["Dropped:", ...c.dropped.map((d) => `  ${d}`)]),
    ]
    if (Result.isSuccess(snap)) lines.push(formatSnapshot(snap.success))
    return text(lines.join("\n"))
  })
}

const studyOpen: ToolDef = {
  name: "study_open",
  sends: ["study.open", "study.copy"],
  description:
    "Open a *.loadpath.json study: replaces the current study, reloads its geometry and re-matches its named sets, supports and loads, reporting anything that moved or was lost. Previous results are cleared; run again to get a verdict.",
  inputSchema: commandArgsSchema("study.open", { copy: COPY_PROPERTY, format: FORMAT_PROPERTY }),
  annotations: annotations("Open a study", mcpCategory("study.open")),
  run: (args, ctx) =>
    args["copy"] !== undefined
      ? copyTo(args, args["copy"], ctx)
      : single(ctx, args, "study.open", async (opened) => {
          const snap = await snapshot(ctx)
          const lines = [`Opened ${opened.path}.`]
          if (opened.note !== undefined) lines.push(opened.note)
          if (Result.isSuccess(snap)) lines.push(formatSnapshot(snap.success))
          const rematch = formatRematch(
            opened.rematch,
            Result.isSuccess(snap) ? snap.success : { items: [], selections: [] },
          )
          if (rematch !== null) lines.push(rematch)
          return text(lines.join("\n"))
        }),
}

export const setupTools: readonly ToolDef[] = [
  geometryImport,
  geometryHeal,
  geometryQuery,
  materialSearch,
  studyApply,
  studyCheck,
  studySnapshot,
  historyUndo,
  studySave,
  studyOpen,
]
