import {
  type LoadpathError,
  type RenderAnnotations,
  type ResultSummary,
  type SweepResult,
  formatVector,
  mcpCategory,
} from "@loadpath/contracts"
import { Result } from "effect"
import { formatProbe, formatSummary, formatSweep, verdictLine } from "@loadpath/text"
import { stillRunning, waitFor } from "../jobs.ts"
import { FORMAT_PROPERTY, commandArgsSchema, objectSchema } from "../schemas.ts"
import {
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

/** The last run's summary, for the verdict line that leads every results reply. */
const currentSummary = (ctx: ToolContext): Promise<Outcome<ResultSummary>> =>
  ctx.client.run({ cmd: "results.summary" })

const summaryReply = (result: Outcome<ResultSummary>, format: "text" | "json"): ToolReply => {
  if (Result.isFailure(result)) return failureAs(format, result.failure)
  return format === "json" ? json(result.success) : text(formatSummary(result.success))
}

const RUN_RETRY =
  "call results_summary to wait for its result (each call waits a while), or study_snapshot to see its progress."

/**
 * Send a long command and wait for it a bounded time; if it is still going, say so from the
 * session's job state. The job keeps going in the session either way.
 */
const waitForJob = async <A>(
  ctx: ToolContext,
  job: Promise<Outcome<A>>,
  retry: string,
  reply: (result: Outcome<A>) => ToolReply,
): Promise<ToolReply> => {
  const outcome = await waitFor(ctx, job)
  if (outcome !== "timeout") return reply(outcome)
  const snap = await snapshot(ctx)
  return Result.isSuccess(snap)
    ? text(stillRunning(snap.success.run, retry))
    : failure(snap.failure)
}

const studyRun: ToolDef = {
  name: "study_run",
  sends: ["study.run"],
  description:
    'Mesh and solve the study, check equilibrium, mesh quality and stress singularities, and return the verdict, quality checks and peak values (the same reply as results_summary). Refuses with the list of problems while study_check reports errors. Takes seconds to minutes; progress is sent as MCP progress notifications when the client asks for them. If it takes longer than this call may wait, the reply starts with "still running:" and the run keeps going: then call results_summary to wait for the result instead of running again. Calling study_run while a run is in progress attaches to that run, and calling it when the results are up to date answers them without solving again.',
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Run the analysis", mcpCategory("study.run")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    return waitForJob(ctx, ctx.client.run({ cmd: "study.run" }), RUN_RETRY, (r) =>
      summaryReply(
        Result.map(r, (answer) => answer.summary),
        format,
      ),
    )
  },
}

const resultsSummary: ToolDef = {
  name: "results_summary",
  sends: ["results.summary"],
  description:
    'Get the last run\'s verdict (PASS/FAIL against the criteria), quality badge and checks (equilibrium, mesh, singularities, convergence, rigid-body), peak von Mises stress, displacement and safety factor with where they occur, singularities left out of the peaks, reactions and mesh size. If a run is in progress it waits for it (up to a limit, then says "still running:"); if the last run failed or was cancelled, it says so. Fails with ResultsStale when the study changed after the run. Read-only.',
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Read the results", mcpCategory("results.summary")),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    return waitForJob(ctx, currentSummary(ctx), RUN_RETRY, (r) => summaryReply(r, format))
  },
}

const resultsProbe: ToolDef = {
  name: "results_probe",
  sends: ["results.probe"],
  description:
    'Read results at a point or over faces of the last run. A point [x, y, z] in mm gives interpolated von Mises, principal stresses, displacement and safety factor there; a target (a name like "hole1", {"faces": [...]}, or a query) gives min, mean and max over those faces. Stress and safety factor inside an excluded singular region are marked NOT TRUSTED, with which singularity and why. The reply starts with the run\'s verdict and quality. Read-only.',
  inputSchema: commandArgsSchema("results.probe"),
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
    return format === "json"
      ? json({ verdict: s.verdict, quality: s.quality, probe: probe.success })
      : text(`${verdictLine(s)}\n${formatProbe(probe.success)}`)
  },
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  vonMises: "von Mises stress (MPa)",
  displacement: "displacement magnitude (mm)",
  safetyFactor: "safety factor",
  mesh: "mesh",
  setup: "setup (supports and loads)",
}

const resultsRender: ToolDef = {
  name: "results_render",
  sends: ["results.render"],
  description:
    'Render a picture: a result contour ("vonMises", "displacement", "safetyFactor") with its legend, the "mesh", or the "setup" (supports and loads drawn on the part, useful to confirm targets before running). Returns a PNG image, a caption with the run\'s verdict and quality, and the texts drawn on it (Max/Min callouts with their points, notes such as a peak hidden in this view). Views: "iso" or along an axis ("+Z" looks from +Z down). Default 800 x 600 px. Read-only.',
  inputSchema: commandArgsSchema("results.render", {}),
  annotations: annotations("Render a picture", mcpCategory("results.render")),
  run: async (args, ctx) => {
    const rendered = await run(ctx, "results.render", args)
    if (Result.isFailure(rendered)) return failure(rendered.failure)
    const r = rendered.success
    const deformed =
      typeof args["deformed"] === "number" && args["deformed"] > 0
        ? `, deformed x${args["deformed"]}`
        : ""
    let caption = `${FIELD_LABELS[r.field] ?? r.field}, ${r.view} view${deformed}, ${r.width} x ${r.height}.`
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
    'Re-run the study once per value of one item field and return a table: verdict, quality, minimum safety factor, peak stress, peak displacement and singularities per value. The study itself is not changed. Example: {"parameter": {"item": "load-1", "field": "value"}, "values": ["250 N", "500 N", "750 N"]}. The user\'s sweep size limit applies (study_snapshot shows it); split bigger sweeps or ask the user. Takes one run per value: if it takes longer than this call may wait, the reply starts with "still running:" and the sweep keeps going.',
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
    return waitForJob(ctx, run(ctx, "study.sweep", rest), SWEEP_RETRY, reply)
  },
}

const reportExport: ToolDef = {
  name: "report_export",
  sends: ["report.export"],
  description:
    "Write a report of the last run as HTML, PDF or Word: verdict and quality checks first, then results, pictures and the setup with who created each item (human or agent). Needs a fresh run. Overwrites an existing file. The reply repeats the verdict.",
  inputSchema: commandArgsSchema("report.export", {}),
  annotations: annotations("Export a report", mcpCategory("report.export")),
  run: async (args, ctx) => {
    const report = await run(ctx, "report.export", args)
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
  resultsRender,
  studySweep,
  reportExport,
]
