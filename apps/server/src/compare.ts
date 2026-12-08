import {
  type CompareMode,
  type LoadpathError,
  type PlacedRender,
  type RenderResult,
  type RunBrief,
  compareRunBriefs,
  loadpathError,
  runBrief,
  runCaption,
} from "@loadpath/contracts"
import type { PackedTessellation } from "@loadpath/session-core"
import { differencePlot, onSharedScale, sharedRange } from "@loadpath/viewport"
import { type RenderOptions, renderPanes } from "@loadpath/viewport/headless"
import { Result } from "effect"
import { type RunResults, noSolution } from "./results.ts"
import { render, renderAnswer, renderInput } from "./results/render.ts"

/*
 * results.render with compare: the last run beside the run before it (two panes, one legend
 * range, one camera), or this run minus the previous one on the same mesh.
 */

type Compared = PlacedRender & { readonly compare: CompareMode }

const briefOf = (r: RunResults): RunBrief => runBrief(r.analysis.summary, r.finishedAt)

/** Every surface point of a run: the other pane fits them too, so both share one camera. */
const pointsOf = (run: RunResults): [number, number, number][] => {
  const p = run.skin?.skin.positions ?? new Float32Array(0)
  const out: [number, number, number][] = []
  for (let i = 0; i + 2 < p.length; i += 3) out.push([p[i] ?? 0, p[i + 1] ?? 0, p[i + 2] ?? 0])
  return out
}

const renderFailed = (error: unknown): LoadpathError =>
  loadpathError(
    "RenderFailed",
    `The renderer failed: ${error instanceof Error ? error.message : String(error)}.`,
    "Try another view or size; results.compare still has the numbers.",
  )

const sideBySide = (
  command: Compared,
  current: RunResults,
  previous: RunResults,
  tessellation: PackedTessellation | null,
): Result.Result<RenderResult, LoadpathError> => {
  const { compare: _compare, ...one } = command
  const width = command.width ?? 1200
  const pane = { ...one, width: Math.floor((width - 2) / 2), height: command.height ?? 600 }
  const options = (run: RunResults, range: { min: number; max: number } | null) =>
    renderInput(range === null ? pane : { ...pane, range }, run.study, tessellation, run)
  return Result.flatMap(Result.all([options(previous, null), options(current, null)]), (first) => {
    const [a, b] = first
    const range = a.plot !== null && b.plot !== null ? sharedRange(a.plot, b.plot) : null
    const again =
      range === null
        ? Result.succeed(first)
        : Result.all([options(previous, range), options(current, range)])
    return Result.flatMap(again, ([p, c]) => {
      const shared = (
        o: RenderOptions,
        label: "Previous run" | "This run",
        run: RunResults,
        other: RunResults,
      ): RenderOptions => ({
        ...o,
        fitAlso: pointsOf(other),
        title: runCaption(label, briefOf(run)),
        plot: o.plot === null || range === null ? o.plot : onSharedScale(o.plot),
      })
      const sentence = compareRunBriefs(briefOf(previous), briefOf(current), {
        sameSetup: false,
        mesh: "same",
      }).sentence
      try {
        const { png, annotations } = renderPanes([
          shared(p, "Previous run", previous, current),
          shared(c, "This run", current, previous),
        ])
        return Result.succeed(
          renderAnswer({
            png,
            field: command.field,
            view: p.view,
            width: pane.width * 2 + 2,
            height: pane.height,
            annotations: { ...annotations, notes: [...annotations.notes, sentence] },
          }),
        )
      } catch (error) {
        return Result.fail(renderFailed(error))
      }
    })
  })
}

/** The skin values a difference subtracts, per field; null when the run has none. */
const skinValues = (
  r: RunResults,
  field: "vonMises" | "displacement" | "safetyFactor",
): Float32Array | null => {
  const s = r.skin
  if (s === null) return null
  return field === "vonMises"
    ? s.vonMises
    : field === "displacement"
      ? s.displacementMagnitude
      : s.safetyFactor
}

const difference = (
  command: Compared,
  current: RunResults,
  previous: RunResults,
  tessellation: PackedTessellation | null,
): Result.Result<RenderResult, LoadpathError> => {
  const field = command.field
  if (field !== "vonMises" && field !== "displacement" && field !== "safetyFactor")
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `A difference subtracts a result; "${field}" is not one.`,
        'Use field "vonMises", "displacement" or "safetyFactor".',
      ),
    )
  if (current.meshKey !== previous.meshKey) {
    const reason =
      compareRunBriefs(briefOf(previous), briefOf(current), { sameSetup: false, mesh: "different" })
        .differenceUnavailable ?? ""
    return Result.fail(
      loadpathError("AnalysisNotAvailable", reason, 'Draw them with compare "side-by-side".'),
    )
  }
  const now = skinValues(current, field)
  const before = skinValues(previous, field)
  const skin = current.skin
  if (now === null || before === null || skin === null || previous.skin === null)
    return Result.fail(noSolution(current.analysis.summary))
  const { compare: _compare, ...one } = command
  return Result.flatMap(renderInput(one, current.study, tessellation, current), (options) => {
    const trusted =
      field === "displacement"
        ? null
        : skin.trusted.map((t, i) => (t === 1 && previous.skin?.trusted[i] === 1 ? 1 : 0))
    const plot = differencePlot({
      field,
      current: now,
      previous: before,
      positions: skin.skin.positions,
      trusted,
      deformation: options.plot?.deformation ?? null,
    })
    return Result.map(
      render(
        { ...options, title: `${options.title ?? ""}, this run minus the previous`, plot },
        field,
      ),
      renderAnswer,
    )
  })
}

/** results.render with compare, against the run before `current`. */
export const comparePicture = (
  command: Compared,
  current: RunResults,
  previous: RunResults,
  tessellation: PackedTessellation | null,
): Result.Result<RenderResult, LoadpathError> =>
  command.compare === "difference"
    ? difference(command, current, previous, tessellation)
    : sideBySide(command, current, previous, tessellation)
