import {
  type LoadpathError,
  type MutatingCommandName,
  type StudySnapshot,
  decodeCommandValue,
  errorReply,
  isMutatingCommandName,
  isRecord,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import { plural } from "../format/numbers.ts"
import {
  authorText,
  formatProblems,
  formatQuery,
  formatRematch,
  formatSnapshot,
  geometryText,
} from "../format/study.ts"
import {
  FORMAT_PROPERTY,
  MUTATING,
  commandArgsSchema,
  objectSchema,
  setupExamples,
  studyApplySchema,
} from "../schemas.ts"
import {
  type Args,
  type ToolContext,
  type ToolDef,
  type ToolReply,
  annotations,
  execute,
  failure,
  failureAs,
  fileLink,
  json,
  snapshot,
  splitFormat,
  text,
} from "../tool.ts"

/** Shared shape of "run one command, decode, format". */
const single = async <A>(
  ctx: ToolContext,
  args: Args,
  cmd: string,
  decode: (value: unknown) => Result.Result<A, LoadpathError>,
  render: (value: A, rest: Args) => Promise<ToolReply> | ToolReply,
): Promise<ToolReply> => {
  const split = splitFormat(args)
  if (Result.isFailure(split)) return failure(split.failure)
  const { format, rest } = split.success
  const outcome = Result.flatMap(await execute(ctx, { ...rest, cmd }), decode)
  if (Result.isFailure(outcome)) return failureAs(format, outcome.failure)
  return format === "json" ? json(outcome.success) : render(outcome.success, rest)
}

const geometryImport: ToolDef = {
  name: "geometry_import",
  description:
    "Load a STEP file (.step/.stp) as the study geometry and list what Loadpath found in it: size, holes and bosses with diameters and axes, and the named outermost planar faces (face.top, face.+X, ...). Re-importing a changed file keeps supports and loads by re-matching their faces, and reports anything it could not match. Paths are relative to the study folder or absolute. Linking a live SolidCraft part is not available yet; export STEP from SolidCraft instead.",
  inputSchema: commandArgsSchema("geometry.import"),
  annotations: annotations("Import geometry", "replace"),
  run: (args, ctx) =>
    single(
      ctx,
      args,
      "geometry.import",
      (v) => decodeCommandValue("geometry.import", v),
      async (imported) => {
        const snap = await snapshot(ctx)
        const lines = [`Imported ${imported.faces} faces, ${imported.features} derived features.`]
        if (Result.isSuccess(snap)) lines.push(geometryText(snap.success))
        const rematch = formatRematch(imported.rematch)
        if (rematch !== null) lines.push(rematch)
        return text(lines.join("\n"))
      },
    ),
}

const geometryQuery: ToolDef = {
  name: "geometry_query",
  description:
    'Find faces, holes and bosses by name, ids or a query, and get their stable names (usable as targets), diameter, axis, normal, area and centroid. Omit target to list every derived feature and named set. Query fields combine: {"target": {"query": {"kind": "hole", "diameter": "6.5 mm ± 0.5 mm", "normal": "+Z"}}} finds holes whose axis is along Z; {"target": {"query": {"kind": "plane", "normal": "+Z", "near": [15, 20, 6], "count": 1}}} finds the upward face closest to a point. Read-only.',
  // The command's top-level "query" shorthand still works; advertising it would repeat the
  // whole query schema, so the tool shows the one form, target.
  inputSchema: commandArgsSchema("geometry.query", { format: FORMAT_PROPERTY }, ["query"]),
  annotations: annotations("Query geometry", "read"),
  run: (args, ctx) =>
    single(
      ctx,
      args,
      "geometry.query",
      (v) => decodeCommandValue("geometry.query", v),
      (result, rest) =>
        text(formatQuery(result, rest["target"] === undefined && rest["query"] === undefined)),
    ),
}

// ---------------------------------------------------------------------------------------------
// study_apply: all-or-nothing batches of setup commands

interface Step {
  readonly index: number
  readonly cmd: string
  readonly entryId: string
  readonly sentence: string
  readonly created: readonly string[]
}

/** A command object whose "cmd" names a setup (mutating) command; its fields are checked by the session. */
type SetupCommand = Readonly<Record<string, unknown>> & { readonly cmd: MutatingCommandName }

const isSetupCommand = (c: unknown): c is SetupCommand =>
  isRecord(c) && isMutatingCommandName(c["cmd"])

const parseApply = (
  args: Args,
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
        'Put the commands in "commands": {"commands": [{"cmd": "material.assign", "material": "al-6061-t6"}]}.',
      ),
    )
  }
  if (!Array.isArray(commands) || commands.length === 0) {
    return Result.fail(
      loadpathError(
        "InvalidArguments",
        '"commands" must be a non-empty list of command objects.',
        'Example: {"commands": [{"cmd": "support.add", "kind": "fixed", "target": "hole1"}]}.',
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
    const tool =
      typeof cmd === "string" && /^[a-z]+\.[a-z]+$/.test(cmd)
        ? ` Use the ${cmd.replace(".", "_")} tool for it.`
        : ""
    return Result.fail(
      loadpathError(
        "NotASetupCommand",
        `commands[${i}] is ${which}, which study_apply does not take: it applies setup commands only. Nothing was run.`,
        `Setup commands: ${[...MUTATING].join(", ")}.${tool}`,
      ),
    )
  }
  return Result.succeed({
    commands: setup,
    dryRun: dryRun ?? false,
  })
}

const withoutAuthor = (sentence: string, ctx: ToolContext): string => {
  const prefix = `${ctx.author.name} (${ctx.author.kind}): `
  return sentence.startsWith(prefix) ? sentence.slice(prefix.length) : sentence
}

/** Undo `steps` newest first, checking each time that the newest history entry is still ours. */
const rollback = async (
  ctx: ToolContext,
  steps: readonly Step[],
): Promise<{ readonly undone: number; readonly problem: string | null }> => {
  let undone = 0
  for (const step of steps.toReversed()) {
    const snap = await snapshot(ctx)
    if (Result.isFailure(snap)) return { undone, problem: snap.failure.message }
    const newest = snap.success.history.at(-1)
    if (newest?.id !== step.entryId) {
      return {
        undone,
        problem: `the newest change is no longer commands[${step.index}] (someone else changed the study meanwhile: ${newest?.sentence ?? "nothing"}), so it was left in place`,
      }
    }
    const undo = await execute(ctx, { cmd: "history.undo" })
    if (Result.isFailure(undo)) return { undone, problem: undo.failure.message }
    undone += 1
  }
  return { undone, problem: null }
}

const range = (from: number, to: number): string =>
  from === to ? `commands[${from}]` : `commands[${from}..${to}]`

const describeSteps = (steps: readonly Step[], snap: StudySnapshot | null): string[] =>
  steps.map((s) => {
    const items = s.created
      .map((id) => snap?.items.find((i) => i.id === id))
      .filter((i) => i !== undefined)
      .map((i) => `${i.id}: ${i.sentence}`)
    if (items.length > 0) return `  [${s.index}] ${items.join("; ")}`
    return `  [${s.index}] ${s.sentence}`
  })

const selectionsText = (snap: StudySnapshot, names: readonly string[]): string[] =>
  snap.selections
    .filter((s) => names.includes(s.name))
    .map((s) => `  set ${s.name} = ${s.members.map((m) => m.label).join(", ")}`)

/** Said when a change leaves results behind: an agent must not quote them as this setup's. */
const STALE_RESULTS =
  "Results: the last run no longer matches this setup. Run study_run again before quoting its numbers."

const studyApply: ToolDef = {
  name: "study_apply",
  description: `Apply setup commands (material, named sets, supports, loads, mesh, criteria, edits) in one all-or-nothing step: if any command fails, the ones already applied are undone and the reply names the failing commands[i], its error and the fix. Each applied command is recorded as yours in the study history. The reply says what each command did (with the faces a target resolved to and new item ids) and the study_check result, so a separate check is not needed. Values need units ("500 N", "5 kg", "2 MPa", "0.5 mm").
Supports: fixed (bolted, clamped or welded faces), pinned (a hole on a pin or bolt that lets it turn), sliding (a face resting on a flat surface). Loads: force (a total force spread over faces), pressure (normal to faces), bearing (a bolt or pin pulling or pushing on a hole: the side of the hole facing the load carries it), remote (a force applied at a point off the part), gravity (the part's own weight).
Examples:
${setupExamples()}
commands_describe gives any command's full fields and more examples.`,
  inputSchema: studyApplySchema(),
  annotations: annotations("Apply setup commands", "change"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const parsed = parseApply(args)
    if (Result.isFailure(parsed)) return failureAs(split.success.format, parsed.failure)
    const { commands, dryRun } = parsed.success
    const steps: Step[] = []
    for (const [index, command] of commands.entries()) {
      const cmd = command.cmd
      const outcome = Result.flatMap(await execute(ctx, command), (v) => decodeCommandValue(cmd, v))
      if (Result.isFailure(outcome)) {
        const { undone, problem } = await rollback(ctx, steps)
        const notRun = commands.length - index - 1
        const undoneText =
          steps.length === 0
            ? "Nothing was changed."
            : problem === null
              ? `${range(0, index - 1)} ${steps.length === 1 ? "was" : "were"} undone, so the study is as it was before this call.`
              : `Only ${undone} of ${steps.length} applied commands were undone: ${problem}. Check study_snapshot.`
        const notRunText =
          notRun > 0 ? ` ${range(index + 1, commands.length - 1)} did not run.` : ""
        if (split.success.format === "json") {
          return {
            ...json({
              ok: false,
              failed: { index, cmd, error: errorReply(outcome.failure) },
              rolledBack: problem === null,
              undone,
              notRun: Array.from({ length: notRun }, (_, k) => index + 1 + k),
            }),
            isError: true,
          }
        }
        return failure(
          outcome.failure,
          `study_apply failed at commands[${index}] (${cmd}). ${undoneText}${notRunText}`,
        )
      }
      const value = outcome.success
      steps.push({
        index,
        cmd,
        entryId: value.entry.id,
        sentence: withoutAuthor(value.sentence, ctx),
        created: value.created,
      })
    }
    const snap = await snapshot(ctx)
    const current = Result.isSuccess(snap) ? snap.success : null
    const names = commands
      .filter((c) => c["cmd"] === "selection.name" && typeof c["name"] === "string")
      .map((c) => String(c["name"]))
    let rolledBackNote = ""
    if (dryRun) {
      const { undone, problem } = await rollback(ctx, steps)
      rolledBackNote =
        problem === null
          ? "Dry run: all of it was undone again; the study is unchanged."
          : `Dry run: only ${undone} of ${steps.length} commands could be undone (${problem}).`
    }
    if (split.success.format === "json") {
      return json({
        ok: true,
        dryRun,
        applied: steps.map((s) => ({
          index: s.index,
          cmd: s.cmd,
          sentence: s.sentence,
          created: s.created,
        })),
        problems: current?.problems ?? null,
      })
    }
    const lines = [
      `${dryRun ? "Dry run applied" : "Applied"} ${plural(steps.length, "command")} as ${authorText(ctx.author)}:`,
      ...describeSteps(steps, current),
      ...(current === null ? [] : selectionsText(current, names)),
      current === null
        ? "Check: unavailable (could not read the study)."
        : formatProblems(current.problems),
    ]
    if (rolledBackNote !== "") lines.push(rolledBackNote)
    else if (current?.results?.stale === true) lines.push(STALE_RESULTS)
    return text(lines.join("\n"))
  },
}

const studyCheck: ToolDef = {
  name: "study_check",
  description:
    "Run the pre-solve checks: missing geometry, material, supports or loads, an under-constrained or free part, targets that no longer resolve, suspicious magnitudes (likely unit mistakes), loads on supported faces. Returns each problem with its fix. study_run refuses while any error remains; study_apply already reports this check after every change. Read-only.",
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Check the study", "read"),
  run: (args, ctx) =>
    single(
      ctx,
      args,
      "study.check",
      (v) => decodeCommandValue("study.check", v),
      (problems) => text(formatProblems(problems)),
    ),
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
  annotations: annotations("Undo", "change"),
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
    const moved = Result.flatMap(
      await execute(ctx, {
        cmd: redo ? "history.redo" : "history.undo",
        ...(steps === undefined ? {} : { steps }),
        ...(to === undefined ? {} : { to }),
      }),
      (v) => decodeCommandValue("history.undo", v),
    )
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
  description:
    "Save the study (geometry reference, named sets, material, supports, loads, mesh, criteria, history with authors) as a diffable *.loadpath.json file. Omit path to save over the file it was opened from. Results are not saved; `loadpath run` or study_run recomputes them. Overwrites an existing file.",
  inputSchema: commandArgsSchema("study.save"),
  annotations: annotations("Save the study", "write"),
  run: (args, ctx) =>
    single(
      ctx,
      args,
      "study.save",
      (v) => decodeCommandValue("study.save", v),
      (saved) => ({
        content: [
          { type: "text", text: `Saved ${saved.path} (${saved.bytes} bytes).` },
          fileLink(saved.path),
        ],
      }),
    ),
}

const studyOpen: ToolDef = {
  name: "study_open",
  description:
    "Open a *.loadpath.json study: replaces the current study, reloads its geometry and re-matches its named sets, supports and loads, reporting anything that moved or was lost. Previous results are cleared; run again to get a verdict.",
  inputSchema: commandArgsSchema("study.open"),
  annotations: annotations("Open a study", "replace"),
  run: (args, ctx) =>
    single(
      ctx,
      args,
      "study.open",
      (v) => decodeCommandValue("study.open", v),
      async (opened) => {
        const snap = await snapshot(ctx)
        const lines = [`Opened ${opened.path}.`]
        if (opened.note !== undefined) lines.push(opened.note)
        if (Result.isSuccess(snap)) lines.push(formatSnapshot(snap.success))
        const rematch = formatRematch(opened.rematch)
        if (rematch !== null) lines.push(rematch)
        return text(lines.join("\n"))
      },
    ),
}

export const setupTools: readonly ToolDef[] = [
  geometryImport,
  geometryQuery,
  studyApply,
  studyCheck,
  studySnapshot,
  historyUndo,
  studySave,
  studyOpen,
]
