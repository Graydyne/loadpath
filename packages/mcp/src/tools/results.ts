import {
  type LoadpathError,
  type RenderAnnotations,
  type ResultSummary,
  decodeCommandValue,
  loadpathError,
} from "@loadpath/contracts"
import type { BackendResult } from "../errors.ts"
import { Result } from "effect"
import { formatProbe, formatSummary, formatSweep, verdictLine } from "../format/results.ts"
import { point } from "../format/numbers.ts"
import { type Job, stillRunning } from "../jobs.ts"
import { FORMAT_PROPERTY, commandArgsSchema, objectSchema } from "../schemas.ts"
import {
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
const summaryOf = (value: unknown) => decodeCommandValue("results.summary", value)

/** The last run's summary, for the verdict line that leads every results reply. */
const currentSummary = async (
  ctx: ToolContext,
): Promise<Result.Result<ResultSummary, LoadpathError>> =>
  Result.flatMap(await execute(ctx, { cmd: "results.summary" }), summaryOf)

const summaryReply = (result: BackendResult, format: "text" | "json"): ToolReply => {
  if (!result.ok) return failureAs(format, result.error)
  const summary = summaryOf(result.value)
  if (Result.isFailure(summary)) return failureAs(format, summary.failure)
  return format === "json" ? json(summary.success) : text(formatSummary(summary.success))
}

const RUN_RETRY =
  "call results_summary to wait for its result (each call waits a while), or study_snapshot to see its progress."

const waitForRun = async (
  ctx: ToolContext,
  job: Job,
  format: "text" | "json",
): Promise<ToolReply> => {
  const outcome = await ctx.jobs.wait(job, ctx.waitMs, ctx.progress, ctx.signal)
  return outcome === "timeout" ? text(stillRunning(job, RUN_RETRY)) : summaryReply(outcome, format)
}

const studyRun: ToolDef = {
  name: "study_run",
  description:
    'Mesh and solve the study, check equilibrium, mesh quality and stress singularities, and return the verdict, quality checks and peak values (the same reply as results_summary). Refuses with the list of problems while study_check reports errors. Takes seconds to minutes; progress is sent as MCP progress notifications when the client asks for them. If it takes longer than this call may wait, the reply starts with "still running:" and the run keeps going: then call results_summary to wait for the result instead of running again. Calling study_run while a run is in progress attaches to that run.',
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Run the analysis", "compute"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const running = ctx.jobs.active("run")
    if (running !== null) return waitForRun(ctx, running, format)
    const finished = ctx.jobs.takeFinished("run", "")
    if (finished !== null) {
      const snap = await snapshot(ctx)
      if (Result.isSuccess(snap) && snap.success.results !== null && !snap.success.results.stale) {
        return summaryReply(finished, format)
      }
    }
    const job = ctx.jobs.start("run", "", () =>
      ctx.backend.execute({ cmd: "study.run" }, ctx.author),
    )
    return waitForRun(ctx, job, format)
  },
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Wait for a run someone else started (the user in the app), polling the snapshot. */
const waitForOtherRun = async (ctx: ToolContext): Promise<string | null> => {
  const deadline = Date.now() + ctx.waitMs
  for (;;) {
    const snap = await snapshot(ctx)
    if (Result.isFailure(snap)) return null
    const run = snap.success.run
    if (run.state === "idle" || (run.kind !== "run" && run.kind !== "sweep")) return null
    await ctx.progress(run.pct, `${run.kind}${run.stage === null ? "" : `: ${run.stage}`}`)
    if (Date.now() >= deadline || ctx.signal.aborted) {
      return `still running: a ${run.kind} started in the app is at ${run.stage ?? "starting"}, ${Math.round(run.pct)}% (since ${run.startedAt}). It keeps going; call results_summary again to keep waiting.`
    }
    await sleep(500)
  }
}

const resultsSummary: ToolDef = {
  name: "results_summary",
  description:
    'Get the last run\'s verdict (PASS/FAIL against the criteria), quality badge and checks (equilibrium, mesh, singularities, convergence, rigid-body), peak von Mises stress, displacement and safety factor with where they occur, singularities left out of the peaks, reactions and mesh size. If a run is in progress it waits for it (up to a limit, then says "still running:"). Fails with ResultsStale when the study changed after the run. Read-only.',
  inputSchema: objectSchema({ format: FORMAT_PROPERTY }),
  annotations: annotations("Read the results", "read"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const running = ctx.jobs.active("run")
    if (running !== null) return waitForRun(ctx, running, format)
    const finished = ctx.jobs.takeFinished("run", "")
    if (finished !== null && !finished.ok) return failureAs(format, finished.error)
    const still = await waitForOtherRun(ctx)
    if (still !== null) return text(still)
    const result = await ctx.backend.execute({ cmd: "results.summary" }, ctx.author)
    return summaryReply(result, format)
  },
}

const resultsProbe: ToolDef = {
  name: "results_probe",
  description:
    'Read results at a point or over faces of the last run. A point [x, y, z] in mm gives interpolated von Mises, principal stresses, displacement and safety factor there; a target (a name like "hole1", {"faces": [...]}, or a query) gives min, mean and max over those faces. Stress and safety factor inside an excluded singular region are marked NOT TRUSTED, with which singularity and why. The reply starts with the run\'s verdict and quality. Read-only.',
  inputSchema: commandArgsSchema("results.probe"),
  annotations: annotations("Probe results", "read"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const format = split.success.format
    const summary = await currentSummary(ctx)
    if (Result.isFailure(summary)) return failureAs(format, summary.failure)
    const probe = Result.flatMap(
      await execute(ctx, { ...split.success.rest, cmd: "results.probe" }),
      (v) => decodeCommandValue("results.probe", v),
    )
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
  description:
    'Render a picture: a result contour ("vonMises", "displacement", "safetyFactor") with its legend, the "mesh", or the "setup" (supports and loads drawn on the part, useful to confirm targets before running). Returns a PNG image, a caption with the run\'s verdict and quality, and the texts drawn on it (Max/Min callouts with their points, notes such as a peak hidden in this view). Views: "iso" or along an axis ("+Z" looks from +Z down). Default 800 x 600 px. Read-only.',
  inputSchema: commandArgsSchema("results.render", {}),
  annotations: annotations("Render a picture", "read"),
  run: async (args, ctx) => {
    const rendered = Result.flatMap(await execute(ctx, { ...args, cmd: "results.render" }), (v) =>
      decodeCommandValue("results.render", v),
    )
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
    ...a.callouts.map((c) => `${c.text} at ${point(c.at)}`),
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
  description:
    'Re-run the study once per value of one item field and return a table: verdict, quality, minimum safety factor, peak stress, peak displacement and singularities per value. The study itself is not changed. Example: {"parameter": {"item": "load-1", "field": "value"}, "values": ["250 N", "500 N", "750 N"]}. The user\'s sweep size limit applies (study_snapshot shows it); split bigger sweeps or ask the user. Takes one run per value: if it takes longer than this call may wait, the reply starts with "still running:" and the sweep keeps going.',
  inputSchema: commandArgsSchema("study.sweep"),
  annotations: annotations("Sweep a parameter", "compute"),
  run: async (args, ctx) => {
    const split = splitFormat(args)
    if (Result.isFailure(split)) return failure(split.failure)
    const { format, rest } = split.success
    const key = JSON.stringify(rest)
    const reply = (result: BackendResult): ToolReply => {
      if (!result.ok) return failureAs(format, result.error)
      const sweep = decodeCommandValue("study.sweep", result.value)
      if (Result.isFailure(sweep)) return failureAs(format, sweep.failure)
      return format === "json" ? json(sweep.success) : text(formatSweep(sweep.success))
    }
    const running = ctx.jobs.active("sweep")
    if (running !== null && running.key !== key) {
      return failureAs(
        format,
        loadpathError(
          "Busy",
          `Another sweep is still running (${running.key}).`,
          "Wait for it: call study_sweep again with exactly those arguments. Start a new sweep after it finishes.",
        ),
      )
    }
    const finished = ctx.jobs.takeFinished("sweep", key)
    if (running === null && finished !== null) return reply(finished)
    const job =
      running ??
      ctx.jobs.start("sweep", key, () =>
        ctx.backend.execute({ ...rest, cmd: "study.sweep" }, ctx.author),
      )
    const outcome = await ctx.jobs.wait(job, ctx.waitMs, ctx.progress, ctx.signal)
    return outcome === "timeout" ? text(stillRunning(job, SWEEP_RETRY)) : reply(outcome)
  },
}

const reportExport: ToolDef = {
  name: "report_export",
  description:
    "Write a report of the last run (HTML; open it in a browser and print to PDF if needed): the setup with who created each item (human or agent), pictures, results, quality checks and the verdict. Needs a fresh run. Overwrites an existing file. The reply repeats the verdict.",
  inputSchema: commandArgsSchema("report.export", {}),
  annotations: annotations("Export a report", "write"),
  run: async (args, ctx) => {
    const report = Result.flatMap(await execute(ctx, { ...args, cmd: "report.export" }), (v) =>
      decodeCommandValue("report.export", v),
    )
    if (Result.isFailure(report)) return failure(report.failure)
    const summary = await currentSummary(ctx)
    const r = report.success
    const images = r.images.length === 0 ? "no pictures" : `pictures: ${r.images.join(", ")}`
    const lines = [
      `Wrote ${r.path} (${Math.ceil(r.bytes / 1024)} kB, ${images}).`,
      ...(Result.isSuccess(summary) ? [`It reports: ${verdictLine(summary.success)}`] : []),
    ]
    return { content: [{ type: "text", text: lines.join("\n") }, fileLink(r.path)] }
  },
}

const studyCancel: ToolDef = {
  name: "study_cancel",
  description:
    "Cancel the run or sweep in progress (whoever started it): the mesher and solver stop, and the study and its last results stay as they were (the results are then marked stale). Fails with NothingToCancel when nothing is running. Use it only when the user asks to stop, or a run is clearly wrong; then ask before running again.",
  inputSchema: objectSchema({}),
  annotations: annotations("Cancel the run", "compute"),
  run: async (_args, ctx) => {
    const result = await execute(ctx, { cmd: "study.cancel" })
    if (Result.isFailure(result)) return failure(result.failure)
    const value = decodeCommandValue("study.cancel", result.success)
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
