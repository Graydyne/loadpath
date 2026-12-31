import {
  type AnalysisOf,
  type LoadpathError,
  type ModalSummary,
  type RunInfo,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import {
  type FreeMotion,
  type FrequencyMode,
  describeFreeMotion,
  solve,
} from "@loadpath/solver-calculix"
import { concluded, gluedNotes, modalVerdictOf, modePairs, refusedVerdict } from "@loadpath/study"
import { Result } from "effect"
import { type Check, UNITS, prepare, shapeWords, shapesAtRoot } from "./eigen.ts"
import { type Analysis, type AnalysisInput, fromAdapter, run, runOf } from "./run.ts"
import { meshCheck, solverCheck } from "./summary.ts"

/*
 * The frequency pipeline (docs/specs/study-types/02): mesh → *FREQUENCY → rigid modes counted
 * and skipped → checks → verdict. A free or partly held part is allowed; the step asks for one
 * extra mode per free motion, so the study still gets the elastic modes it asked for.
 */

/** A mode is a rigid motion when it is below 1 Hz and below 1% of the first elastic mode (spec §7). */
const RIGID_HZ = 1
const RIGID_SHARE = 0.01

/** The modes found must move this share of the mass along each held direction (ASCE 7 §12.9.1). */
const MASS_SHARE = 0.9

const AXES = ["x", "y", "z"] as const

/** Split the modes ccx found into rigid motions near 0 Hz and elastic modes. */
const splitRigid = (
  modes: readonly FrequencyMode[],
): { rigid: readonly FrequencyMode[]; elastic: readonly FrequencyMode[] } => {
  const firstElastic = modes.find((m) => m.frequency >= RIGID_HZ)?.frequency ?? Infinity
  const isRigid = (m: FrequencyMode) =>
    m.frequency < RIGID_HZ && m.frequency < RIGID_SHARE * firstElastic
  return { rigid: modes.filter(isRigid), elastic: modes.filter((m) => !isRigid(m)) }
}

/** The axes no free translation moves along: the directions mass participation is judged on. */
const heldAxes = (free: readonly FreeMotion[]): readonly (0 | 1 | 2)[] =>
  ([0, 1, 2] as const).filter(
    (k) => !free.some((m) => m.kind === "translation" && Math.abs(m.direction[k]) > 0.5),
  )

const refused = (
  headline: string,
  detail: string,
  checks: readonly Check[],
  runInfo: RunInfo,
  mesh: ModalSummary["mesh"],
): ModalSummary => ({
  analysis: "modal",
  status: "refused",
  verdict: refusedVerdict(headline, detail, []),
  quality: { badge: "red", checks: [...checks] },
  mesh,
  run: runInfo,
  units: UNITS,
  modes: [],
  massParticipation: { x: 0, y: 0, z: 0 },
  rigidModes: { count: 0, motions: "" },
})

export const runModal = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"modal">,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  const prepared = await prepare(input)
  if (Result.isFailure(prepared)) return Result.fail(prepared.failure)
  const { meshed, mapped, ccx, mesh, plan } = prepared.success
  input.onProgress("solving", 0)
  const { loads: _loads, ...held } = mapped.request
  const solved = await run(
    solve("frequency", {
      ...held,
      modes: analysis.modes,
      range:
        analysis.range === null
          ? null
          : { from: analysis.range.from.value, to: analysis.range.to.value },
    }),
    input,
  )
  if (Result.isFailure(solved)) return Result.fail(fromAdapter(solved.failure))
  input.onProgress("post", 0)
  const result = solved.success
  const runInfo = runOf(input, ccx, meshed, result.solver, plan.globalSize)
  const meshQuality = meshCheck(meshed.quality)
  const solver = solverCheck(result.warnings)
  const { rigid, elastic: found } = splitRigid(result.modes)
  const motions = describeFreeMotion(result.free)
  const done = (summary: ModalSummary): Result.Result<Analysis, LoadpathError> =>
    Result.succeed({ ready: input.ready, summary, solution: null })

  if (rigid.length > result.free.length) {
    // More modes near 0 Hz than the supports leave free: a piece moves without deforming.
    const extra = rigid[result.free.length]
    const where =
      extra === undefined
        ? ""
        : ` (${shapeWords(input.ready, meshed.mesh, [extra.shape], plan.globalSize).motion})`
    const message = `${rigid.length} modes are near 0 Hz but the supports leave only ${result.free.length} free motions: part of the model moves without deforming${where}.`
    return done(
      refused(
        "No frequencies: part of the model moves freely without deforming.",
        message,
        [meshQuality, solver, { id: "rigidModes", status: "fail", message }],
        runInfo,
        mesh,
      ),
    )
  }
  const elastic = found.slice(0, analysis.modes)
  const [first, ...rest] = elastic
  if (first === undefined) {
    const message =
      analysis.range === null
        ? "CalculiX found no elastic modes."
        : `CalculiX found no modes from ${analysis.range.from.text} to ${analysis.range.to.text}.`
    return done(
      refused(
        "No frequencies: no elastic mode was found.",
        message,
        [meshQuality, solver, { id: "modesFound", status: "fail", message }],
        runInfo,
        mesh,
      ),
    )
  }

  const fraction = (k: 0 | 1 | 2) => {
    const total = result.totalMass[k]
    return total > 0 ? elastic.reduce((s, m) => s + m.effectiveMass[k], 0) / total : 0
  }
  const massParticipation = { x: fraction(0), y: fraction(1), z: fraction(2) }
  const short = heldAxes(result.free).filter((k) => fraction(k) < MASS_SHARE)
  const frequencies = elastic.map((m) => m.frequency)
  const pairs = modePairs(frequencies)
  const shapes = shapesAtRoot(
    frequencies,
    elastic.map((m) => m.shape),
  )
  const modes = elastic.map((m, i) => {
    const words = shapeWords(input.ready, meshed.mesh, shapes[i] ?? [m.shape], plan.globalSize)
    const share = (k: 0 | 1 | 2) =>
      result.totalMass[k] > 0 ? m.effectiveMass[k] / result.totalMass[k] : 0
    return {
      n: i + 1,
      frequency: m.frequency,
      participation: { x: share(0), y: share(1), z: share(2) },
      peak: words.peak,
      motion: words.motion,
      pairedWith: pairs[i] ?? null,
    }
  })

  const asked = analysis.modes
  const modesFound: Check =
    elastic.length >= asked
      ? { id: "modesFound", status: "pass", message: `Found the ${asked} modes asked for.` }
      : {
          id: "modesFound",
          status: "warn",
          message:
            analysis.range === null
              ? `Found ${elastic.length} of the ${asked} modes asked for.`
              : `Found ${elastic.length} modes up to ${analysis.range.to.text}; there may be more above.`,
          value: elastic.length,
        }
  const rigidModes: Check =
    result.free.length === 0
      ? { id: "rigidModes", status: "pass", message: "The supports hold the part: no rigid modes." }
      : rigid.length === result.free.length
        ? {
            id: "rigidModes",
            status: "pass",
            message: `The supports leave the part free to ${motions}: its ${rigid.length} rigid modes near 0 Hz were counted and skipped.`,
            value: rigid.length,
          }
        : {
            id: "rigidModes",
            status: "warn",
            message: `The supports leave ${result.free.length} free motions but only ${rigid.length} modes came out near 0 Hz: the lowest modes may still include a rigid motion.`,
            value: rigid.length,
          }
  const massCheck: Check =
    short.length === 0
      ? {
          id: "massParticipation",
          status: "pass",
          message: `The ${elastic.length} modes move ${([0, 1, 2] as const).map((k) => `${formatPercent(fraction(k) * 100)} along ${AXES[k].toUpperCase()}`).join(", ")} of the mass.`,
        }
      : {
          id: "massParticipation",
          status: "warn",
          message: `The ${elastic.length} modes found carry ${short.map((k) => `${formatPercent(fraction(k) * 100)} of the mass along ${AXES[k].toUpperCase()}`).join(" and ")} (90% wanted); ask for more modes if the part is shaken that way.`,
          value: Math.min(...short.map((k) => fraction(k) * 100)),
          fix: { cmd: "study.set", analysis: { type: "modal", modes: Math.min(50, 2 * asked) } },
        }
  const checks = [meshQuality, solver, modesFound, rigidModes, massCheck]
  if (meshQuality.status === "fail")
    return done(
      refused(
        "No frequencies: the mesh failed its quality check.",
        meshQuality.message,
        checks,
        runInfo,
        mesh,
      ),
    )
  const verdict = modalVerdictOf({ criteria: analysis.criteria, modes: [first, ...rest] })
  const pair = modes[0]?.pairedWith
  const notes = [
    ...gluedNotes(input.ready.study, input.ready.geometry),
    ...verdict.notes,
    ...(pair === null || pair === undefined
      ? []
      : [
          `Modes 1 and ${pair} are a pair at nearly the same frequency: the part bends the same way in two directions (a symmetric section).`,
        ]),
  ]
  const {
    verdict: final,
    quality,
    badge,
  } = concluded(
    {
      outcome: verdict.outcome,
      headline: verdict.headline,
      detail: `Mode 1, ${formatNumber(first.frequency)} Hz: ${modes[0]?.motion ?? ""}.`,
      pass: verdict.pass,
      motion: verdict.motion,
      missed: verdict.missed,
      notes,
      ...(verdict.fix === undefined ? {} : { fix: verdict.fix }),
    },
    checks,
  )
  return done({
    analysis: "modal",
    status: badge === "green" ? "ok" : "warning",
    verdict: final,
    quality,
    mesh,
    run: runInfo,
    units: UNITS,
    modes,
    massParticipation,
    rigidModes: { count: rigid.length, motions: rigid.length === 0 ? "" : motions },
  })
}
