import {
  type LoadpathError,
  type MeshGenerated,
  MeshGeneratedSchema,
  ProbeResultSchema,
  type RenderAnnotations,
  type ResultSummary,
  ResultSummarySchema,
  StaticSummarySchema,
  EXPORT_PLOTS,
  REPORT_FORMATS,
  RESULT_EXPORT_FILE,
  type SweepResult,
  formatVector,
  loadpathError,
  mcpCategory,
  resultExportFormatOf,
  quoteInput,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import {
  formatFollow,
  formatIssueDraft,
  formatListed,
  formatProbe,
  formatSummary,
  formatSweep,
  verdictLine,
} from "@loadpath/text"
import { stillRunning, waitFor } from "../jobs.ts"
import { type StillRunning, StillRunningSchema, jsonReply } from "../output.ts"
import {
  CLIP_PROPERTY,
  FORMAT_PROPERTY,
  commandArgsSchema,
  objectSchema,
  reword,
} from "../schemas.ts"
import {
  type ErrorReply,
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
} from "../tool.ts"

type Outcome<A> = Result.Result<A, LoadpathError>

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/** The last run's summary, for the verdict line that leads every results reply. */
const currentSummary = (ctx: ToolContext): Promise<Outcome<ResultSummary>> =>
  ctx.client.run({ cmd: "results.summary" })

/** study_run's and results_summary's JSON: the run's summary, or that it is still running. */
export const SUMMARY_JSON = jsonReply(Schema.Union([ResultSummarySchema, StillRunningSchema]))

/** study_run's JSON: SUMMARY_JSON's, or with mesh: true the mesh made on its own. */
export const RUN_JSON = jsonReply(
  Schema.Union([ResultSummarySchema, StillRunningSchema, MeshGeneratedSchema]),
)

const meshText = (m: MeshGenerated): string =>
  `${m.outcome === "alreadyMeshed" ? "Already meshed for this setup: " : "Meshed: "}${m.mesh.sentence}`

const summaryReply = (result: Outcome<ResultSummary>, format: Format): ToolReply => {
  if (Result.isFailure(result)) return failureAs(format, result.failure)
  return SUMMARY_JSON.reply(result.success, format, formatSummary)
}

const runningReply =
  (format: Format) =>
  (running: StillRunning): ToolReply =>
    SUMMARY_JSON.reply(running, format, (r) => r.stillRunning)

const RUN_RETRY =
  "call results_summary to wait for its result (each call waits a while), or study_snapshot to see its progress."

/**
 * Send a long command and wait for it a bounded time; if it is still going, say so from the
 * session's job state. The job keeps going in the session either way.
 */
const waitForJob = async <A, R extends ToolReply>(
  ctx: ToolContext,
  job: Promise<Outcome<A>>,
  retry: string,
  reply: (result: Outcome<A>) => R,
  running: (state: StillRunning) => R,
): Promise<R | ErrorReply> => {
  const outcome = await waitFor(ctx, job)
  if (outcome !== "timeout") return reply(outcome)
  const snap = await snapshot(ctx)
  if (Result.isFailure(snap)) return failure(snap.failure)
  const state = snap.success.run
  return running({ stillRunning: stillRunning(state, retry), run: state })
}

const studyRun: ToolDef = {
  name: "study_run",
  sends: ["study.run", "mesh.generate", "study.converge", "study.follow"],
  description:
    'Mesh and solve, check equilibrium, mesh quality and singularities; return the verdict, checks and peaks (as results_summary), how the verdict changed since the last run and, with a goal, this version\'s rank. reimport: true first re-reads the part\'s file (after a CAD re-export); a support or load that doesn\'t re-match stops the run with its fix. autoRerun: true/false re-imports and re-runs on its own when the file changes. mesh: true only meshes and reports size and quality. converge: true also solves two coarser meshes and says if the numbers are mesh independent (needs up-to-date results; region: "peak" only round the weakest spot; finer: true uses finer meshes). Refuses with the problems while study_check reports errors. If it outlasts this call, the reply starts with "still running:" and it goes on: call results_summary to wait. Attaches to a run in progress; answers up-to-date results without solving.',
  inputSchema: objectSchema({
    reimport: { type: "boolean" },
    autoRerun: { type: "boolean" },
    mesh: { type: "boolean" },
    converge: { type: "boolean" },
    region: { enum: ["part", "peak"] },
    finer: { type: "boolean" },
    format: FORMAT_PROPERTY,
  }),
  annotations: annotations("Run the analysis", mcpCategory("study.run")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const { format, rest } = split.success
    const { mesh, converge, reimport, autoRerun, ...study } = rest
    if (autoRerun !== undefined) {
      const follow = await run(ctx, "study.follow", { autoRerun })
      if (Result.isFailure(follow)) return failureAs(format, follow.failure)
      // Only turning automatic re-runs on or off: say so, and run nothing.
      if (reimport === undefined && mesh === undefined && converge === undefined)
        return format === "json" ? json(follow.success) : text(formatFollow(follow.success))
    }
    if (converge === true)
      return waitForJob(
        ctx,
        run(ctx, "study.converge", study),
        RUN_RETRY,
        (r) => summaryReply(r, format),
        runningReply(format),
      )
    if (converge !== undefined && converge !== false)
      return failure(
        loadpathError(
          "InvalidArguments",
          `"converge" must be true or false, got ${quoteInput(converge)}.`,
          "Pass converge: true to check mesh independence, or leave it out to run.",
        ),
      )
    if (mesh !== undefined && typeof mesh !== "boolean")
      return failure(
        loadpathError(
          "InvalidArguments",
          `"mesh" must be true or false, got ${quoteInput(mesh)}.`,
          "Pass mesh: true to mesh without solving, or leave it out to run.",
        ),
      )
    if (mesh === true)
      return waitForJob(
        ctx,
        ctx.client.run({ cmd: "mesh.generate" }),
        "send study_run with mesh: true again to wait for the mesh, or study_snapshot to see its progress.",
        (r) =>
          Result.isFailure(r)
            ? failureAs(format, r.failure)
            : RUN_JSON.reply(r.success, format, meshText),
        (running) => RUN_JSON.reply(running, format, (x) => x.stillRunning),
      )
    if (reimport !== undefined && typeof reimport !== "boolean")
      return failure(
        loadpathError(
          "InvalidArguments",
          `"reimport" must be true or false, got ${quoteInput(reimport)}.`,
          "Pass reimport: true after the part's file was exported again, or leave it out to run.",
        ),
      )
    return waitForJob(
      ctx,
      ctx.client.run(reimport === true ? { cmd: "study.run", reimport } : { cmd: "study.run" }),
      RUN_RETRY,
      (r) =>
        summaryReply(
          Result.map(r, (answer) => answer.summary),
          format,
        ),
      runningReply(format),
    )
  },
}

const resultsSummary: ToolDef = {
  name: "results_summary",
  sends: ["results.summary"],
  description:
    'Get the last run\'s verdict (PASS/FAIL), quality and its checks, peak von Mises, displacement and safety factor with where they occur, singularities left out of the peaks, reactions, mesh size, and what changed since the previous run. Waits for a run in progress (up to a limit, then says "still running:"); says so if the last run failed or was cancelled. Fails with ResultsStale when the study changed after the run. Read-only.',
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Read the results", mcpCategory("results.summary")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    return waitForJob(
      ctx,
      currentSummary(ctx),
      RUN_RETRY,
      (r) => summaryReply(r, format),
      runningReply(format),
    )
  },
}

/**
 * results_probe's place, compactly (the full selector schema is geometry_query's, about 3.5k
 * characters); the session decodes it exactly and names what is wrong.
 */
const PROBE_AT = {
  anyOf: [
    { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
    { type: "string" },
    { type: "object" },
  ],
  description:
    'A point [x, y, z] in mm; "weakest" or "max"; or faces as geometry_query takes them ("hole1", {"faces": [...]}, {"query": {...}}).',
}

/** results_probe's JSON: the probe, led by the run's verdict and quality. */
export const PROBE_JSON = jsonReply(
  Schema.Struct({
    verdict: StaticSummarySchema.fields.verdict,
    quality: StaticSummarySchema.fields.quality,
    probe: ProbeResultSchema,
  }),
)

const resultsProbe: ToolDef = {
  name: "results_probe",
  sends: ["results.probe"],
  description:
    "Read results at a point or over faces of the last run. A point [x, y, z] in mm gives interpolated von Mises, principal stresses, displacement, safety factor and error estimate there; faces give min, mean and max over those faces. Stress and safety factor inside an excluded singular region are marked NOT TRUSTED, with which singularity and why. The reply starts with the run's verdict and quality. Read-only.",
  inputSchema: commandArgsSchema("results.probe", { at: PROBE_AT, format: FORMAT_PROPERTY }),
  annotations: annotations("Probe results", mcpCategory("results.probe")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const summary = await currentSummary(ctx)
    if (Result.isFailure(summary)) return failureAs(format, summary.failure)
    const probe = await run(ctx, "results.probe", split.success.rest)
    if (Result.isFailure(probe)) return failureAs(format, probe.failure)
    const s = summary.success
    return PROBE_JSON.reply(
      { verdict: s.verdict, quality: s.quality, probe: probe.success },
      format,
      (p) => `${verdictLine(s)}\n${formatProbe(p.probe)}`,
    )
  },
}

/**
 * results_list's target, compactly: the full selector schema is geometry_query's (about 3.5k
 * characters) and the session decodes the target exactly, naming what is wrong.
 */
const LIST_PATH = {
  type: "object",
  description:
    'A line through the part: {"from": [x, y, z], "to": [x, y, z], "points": 21} in mm (2 to 501 points, ends included), values interpolated.',
}

const LIST_TARGET = {
  anyOf: [{ type: "string" }, { type: "object" }],
  description:
    'Faces, one row per node: a selector as geometry_query takes it ("hole1", {"faces": [...]}, {"query": {...}}).',
}

const resultsList: ToolDef = {
  name: "results_list",
  sends: ["results.list"],
  description:
    "List result values as a table, units in the header: along a path, at every node of a target's faces, or on a section's cut face. Each row ends with trusted yes/no (no: inside an excluded singular region). CSV unless format is \"json\"; the reply starts with the run's verdict and quality. Read-only.",
  inputSchema: commandArgsSchema("results.list", {
    target: LIST_TARGET,
    path: LIST_PATH,
    section: CLIP_PROPERTY,
  }),
  annotations: annotations("List results", mcpCategory("results.list")),
  run: async (args, ctx) => {
    const summary = await currentSummary(ctx)
    if (Result.isFailure(summary)) return failure(summary.failure)
    const listed = await run(ctx, "results.list", { format: "csv", ...args })
    if (Result.isFailure(listed)) return failure(listed.failure)
    const l = listed.success
    if (l.format === "json") return json({ verdict: summary.success.verdict, list: l })
    return text(`${verdictLine(summary.success)}\n${formatListed(l)}`)
  },
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  vonMises: "von Mises stress (MPa)",
  displacement: "displacement magnitude (mm)",
  safetyFactor: "safety factor",
  error: "error estimate (relative to the part's mean stress)",
  principalMax: "largest principal stress P1 (MPa)",
  principalMin: "smallest principal stress P3 (MPa)",
  plasticStrain: "equivalent plastic strain (%)",
  damage: "fatigue damage (Miner's sum of the required cycles)",
  temperature: "temperature (°C)",
  heatFlux: "heat flux (W/m^2)",
  mesh: "mesh",
  setup: "setup (supports and loads)",
}

/** results_render's fields in fewer words than the command's own (commands_describe has those). */
const RENDER_WORDS: Readonly<Record<string, string | null>> = {
  field:
    'A field results_summary lists ("vonMises", "displacement", "safetyFactor"…); "setup": supports and loads; "mesh": the elements; "meshQuality": their quality (mesh.generate first); "error": where the mesh is too coarse.',
  view: '"iso" (default) or looking along an axis.',
  deformed: '"auto" or a factor (1 = true scale); 0: undeformed.',
  fos: '"contour", or "belowTarget": red below the target, the rest grey.',
  undeformed: "Outline the undeformed shape over a deformed one.",
  isolate: '"singular": dim all but the excluded sharp corners.',
  stress: '"averaged" (default) or "element"; vonMises only.',
  range:
    'Legend range: "auto", "limit" (yield, or the target safety factor) or {"min": a, "max": b}.',
  width: "Default 800.",
  height: "Default 600.",
  theme: null,
  frame: '"weakest" closes in on the governing point.',
  compare:
    'With the previous run: "side-by-side" (one legend, one camera) or "difference" (this minus that; same mesh only).',
}

const resultsRender: ToolDef = {
  name: "results_render",
  sends: ["results.render"],
  description:
    "Render a PNG of a result with its legend, the mesh, or the setup (to confirm supports and loads before running). The caption gives the verdict, its quality and every text drawn (Max/Min callouts, notes). Read-only.",
  // field is a described string, not an enum: which fields exist depends on the study's type, and
  // the session decodes it exactly, naming the valid ones (study-types 00, T1).
  inputSchema: reword(
    commandArgsSchema("results.render", { clip: CLIP_PROPERTY, field: { type: "string" } }),
    RENDER_WORDS,
  ),
  annotations: annotations("Render a picture", mcpCategory("results.render")),
  run: async (args, ctx) => {
    const rendered = await run(ctx, "results.render", args)
    if (Result.isFailure(rendered)) return failure(rendered.failure)
    const r = rendered.success
    const deformed =
      args["deformed"] === "auto"
        ? ", deformed at the automatic scale"
        : typeof args["deformed"] === "number" && args["deformed"] > 0
          ? `, deformed x${args["deformed"]}`
          : ""
    const compared =
      args["compare"] === "side-by-side"
        ? ", the previous run (left) beside this one on one scale"
        : args["compare"] === "difference"
          ? ", this run minus the previous one"
          : ""
    let caption = `${FIELD_LABELS[r.field] ?? r.field}${compared}, ${r.view} view${deformed}, ${r.width} x ${r.height}.`
    if (r.field !== "setup" && r.field !== "mesh") {
      const summary = await currentSummary(ctx)
      if (Result.isSuccess(summary)) caption = `${caption} ${verdictLine(summary.success)}`
    }
    const drawn = pictureText(r.annotations)
    return {
      content: [
        { type: "image", data: r.base64, mimeType: r.mimeType },
        { type: "text", text: drawn === null ? caption : `${caption}\n${drawn}` },
      ],
    }
  },
}

/** The texts drawn on the picture, in one line: what an agent would otherwise have to read from pixels. */
const pictureText = (a: RenderAnnotations): string | null => {
  const parts = [
    ...a.callouts.map((c) => `${c.text} at ${formatVector(c.at)}`),
    ...(a.legend === null
      ? []
      : [
          `legend ${a.legend.heading} ${a.legend.ticks.at(-1) ?? ""} to ${a.legend.ticks[0] ?? ""}`,
        ]),
    ...a.notes,
    ...a.key,
  ]
  return parts.length === 0 ? null : `On the picture: ${parts.join("; ")}.`
}

const SWEEP_RETRY =
  "call study_sweep again with the same arguments; it attaches to this sweep and returns its table."

const studySweep: ToolDef = {
  name: "study_sweep",
  sends: ["study.sweep"],
  description:
    'Re-run the study once per value of one item field and return a table: verdict, quality, minimum safety factor, peak stress, peak displacement and singularities per value. The study itself is not changed. The user\'s sweep size limit applies (study_snapshot shows it); split bigger sweeps or ask the user. Takes one run per value (a linear static study with one load is solved once and scaled; the reply says which values were): if it takes longer than this call may wait, the reply starts with "still running:" and the sweep keeps going.',
  inputSchema: commandArgsSchema("study.sweep"),
  annotations: annotations("Sweep a parameter", mcpCategory("study.sweep")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const { format, rest } = split.success
    const reply = (sweep: Outcome<SweepResult>): ToolReply => {
      if (Result.isFailure(sweep)) return failureAs(format, sweep.failure)
      return format === "json" ? json(sweep.success) : text(formatSweep(sweep.success))
    }
    return waitForJob(ctx, run(ctx, "study.sweep", rest), SWEEP_RETRY, reply, (r) =>
      text(r.stillRunning),
    )
  },
}

/** results.export's formats ride on report_export: the same "write a file of the last run". */
const RESULT_FILES = ["viewer", "vtu", "gif"] as const
const isResultFile = (v: unknown): v is (typeof RESULT_FILES)[number] =>
  RESULT_FILES.some((f) => f === v)

const reportExport: ToolDef = {
  name: "report_export",
  sends: ["report.export", "results.export", "diagnostics.report"],
  description:
    "Write the last run to a file: a report (HTML, PDF, Word; verdict and checks first, then results, pictures and who set up what), or the results for people without Loadpath. Needs a fresh run. Overwrites. The reply repeats the verdict. With issue: a draft bug report whose link the person files.",
  inputSchema: commandArgsSchema("report.export", {
    format: {
      type: "string",
      enum: [...REPORT_FORMATS, ...RESULT_FILES],
      description:
        'Report: "html", "pdf", "docx". Results: "viewer" (one offline HTML page), "vtu" (ParaView), "gif" (deformation loop). Default: the path\'s extension, else "html".',
    },
    field: { type: "string", enum: [...EXPORT_PLOTS], description: "gif's plot." },
    issue: {
      ...commandArgsSchema("diagnostics.report", {}),
      description: "Instead of the report: draft an issue.",
    },
  }),
  annotations: annotations("Export a report", mcpCategory("report.export")),
  run: async (args, ctx) => {
    const { issue, field, ...rest } = args
    if (issue !== undefined) {
      const draft = await run(ctx, "diagnostics.report", isObject(issue) ? issue : {})
      return Result.isFailure(draft)
        ? failure(draft.failure)
        : text(formatIssueDraft(draft.success))
    }
    // A ".html" path is a report unless the viewer is asked for; ".vtu" and ".gif" name results.
    const named = typeof rest["path"] === "string" ? resultExportFormatOf(rest["path"]) : null
    const format = rest["format"] ?? (named === "viewer" ? undefined : named)
    if (isResultFile(format)) {
      const path = rest["path"]
      const file = await run(ctx, "results.export", {
        format,
        ...(path === undefined ? {} : { path }),
        ...(field === undefined ? {} : { field }),
      })
      if (Result.isFailure(file)) return failure(file.failure)
      const summary = await currentSummary(ctx)
      const r = file.success
      const lines = [
        `Wrote ${r.path} (${Math.ceil(r.bytes / 1024)} kB${r.frames === undefined ? "" : `, ${r.frames} frames`}). ${RESULT_EXPORT_FILE[format].opens}`,
        r.note,
        ...(Result.isSuccess(summary) ? [`It shows: ${verdictLine(summary.success)}`] : []),
      ]
      return { content: [{ type: "text", text: lines.join("\n") }, fileLink(r.path)] }
    }
    const report = await run(ctx, "report.export", rest)
    if (Result.isFailure(report)) return failure(report.failure)
    const summary = await currentSummary(ctx)
    const r = report.success
    const images = r.images.length === 0 ? "no pictures" : `pictures: ${r.images.join(", ")}`
    const lines = [
      `Wrote ${r.path} (${r.format}, ${Math.ceil(r.bytes / 1024)} kB, ${images}).`,
      ...(r.app === undefined
        ? []
        : [
            r.app === "shown"
              ? "The app now shows the report."
              : "No app is open, so nobody was shown the report.",
          ]),
      ...(Result.isSuccess(summary) ? [`It reports: ${verdictLine(summary.success)}`] : []),
    ]
    return { content: [{ type: "text", text: lines.join("\n") }, fileLink(r.path)] }
  },
}

const studyCancel: ToolDef = {
  name: "study_cancel",
  sends: ["study.cancel"],
  description:
    "Cancel the run or sweep in progress (whoever started it): the mesher and solver stop, and the study and its last results stay as they were (the results are then marked stale). Fails with NothingToCancel when nothing is running. Use it only when the user asks to stop, or a run is clearly wrong; then ask before running again.",
  inputSchema: objectSchema({}),
  annotations: annotations("Cancel the run", mcpCategory("study.cancel")),
  run: async (_args, ctx) => {
    const value = await ctx.client.run({ cmd: "study.cancel" })
    if (Result.isFailure(value)) return failure(value.failure)
    return text(
      `Cancelled the ${value.success.cancelled}. The study and its last results are as they were before it.`,
    )
  },
}

export const resultTools: readonly ToolDef[] = [
  studyRun,
  studyCancel,
  resultsSummary,
  resultsProbe,
  resultsList,
  resultsRender,
  studySweep,
  reportExport,
]
