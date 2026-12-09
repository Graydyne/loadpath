import {
  type ExpectedHold,
  type Expectations,
  type FaceId,
  type LoadpathError,
  type MaterialId,
  type Problem,
  type Selector,
  type StudyChecked,
  type SuggestedFix,
  commandText,
  formatNumber,
  formatQuantity,
  materialLibrary,
  stressCriteriaOf,
  withMessage,
} from "@loadpath/contracts"
import { studyMaterials } from "./bodies"
import { SUPPORT_STUDY } from "./kinds/supports"
import { Result } from "effect"
import { checkStudy } from "./checks"
import { itemLabel } from "./describe"
import { type ExpectedAt, loadProblems } from "./expect-loads"
import { type Region, mismatch, placeWords, regionWords, selectorJson } from "./expect-words"
import type { LoadedGeometry } from "./features"
import { intentOf } from "./intent"
import { type Study, type SupportItem, itemsOf, loadedGeometry, targetFaces } from "./model"
import { resolveSelector } from "./resolve"

/*
 * study.check against the request: the pre-solve checks, the setup in words, and, given the
 * request's facts (`expect`), every way the setup differs from them. Regions are compared by the
 * faces they resolve to, so "the base holes" as a query, a named set and each hole by name agree
 * when they are the same faces.
 */

const materialProblems = (study: Study, expected: MaterialId): readonly Problem[] => {
  // In an assembly the request's material is one body's: it matches when some body has it.
  const materials = studyMaterials(study)
  if (materials.some((m) => m.id === expected)) return []
  const command: SuggestedFix = { cmd: "material.assign", material: expected }
  const has =
    materials.length === 0
      ? "no material is assigned"
      : `the study uses ${materials.map((m) => m.properties.name).join(" and ")}`
  return [
    mismatch(
      "MaterialMismatch",
      `The request names ${materialLibrary[expected].name}, but ${has}.`,
      `Assign it: ${commandText(command)}.`,
      { command },
    ),
  ]
}

const criteriaProblems = (study: Study, expected: Expectations): readonly Problem[] => {
  const criteria = stressCriteriaOf(study.analysis)
  const none = criteria === null ? "this type of study judges no stress" : "the study sets none"
  const problems: Problem[] = []
  const factor = expected.targetSafetyFactor
  const actualFactor = criteria?.targetSafetyFactor ?? null
  if (factor !== undefined && (actualFactor === null || Math.abs(actualFactor - factor) > 1e-9)) {
    const command: SuggestedFix = { cmd: "study.set", targetSafetyFactor: factor }
    problems.push(
      mismatch(
        "CriterionMismatch",
        `The request asks for a safety factor of at least ${formatNumber(factor)}, but ${actualFactor === null ? none : `the study's target is ${formatNumber(actualFactor)}`}.`,
        `Set it: ${commandText(command)}.`,
        criteria === null ? {} : { command },
      ),
    )
  }
  const limit = expected.maxDisplacement
  const actualLimit = criteria?.maxDisplacement ?? null
  if (
    limit !== undefined &&
    (actualLimit === null || Math.abs(actualLimit.value - limit.value) > 1e-3 * limit.value)
  ) {
    const command: SuggestedFix = { cmd: "study.set", maxDisplacement: limit.text }
    problems.push(
      mismatch(
        "CriterionMismatch",
        `The request limits displacement to ${formatQuantity(limit.value, "length")}, but ${actualLimit === null ? none : `the study's limit is ${formatQuantity(actualLimit.value, "length")}`}.`,
        `Set it: ${commandText(command)}.`,
        criteria === null ? {} : { command },
      ),
    )
  }
  return problems
}

interface HeldAt {
  readonly hold: ExpectedHold
  readonly region: Region
}

const holdsWords = (supports: readonly SupportItem[], geometry: LoadedGeometry): string =>
  supports.length === 0
    ? "Nothing is held."
    : `The setup holds ${supports.map((s) => `${placeWords(geometry, targetFaces(s.target))} (${itemLabel(s)}, ${s.command.kind})`).join("; ")}.`

const supportProblems = (
  study: Study,
  geometry: LoadedGeometry,
  expected: readonly HeldAt[],
): readonly Problem[] => {
  const supports = itemsOf(study, "support").filter(
    (s) => !s.suppressed && s.target.status !== "lost",
  )
  const heldBy = new Map<FaceId, SupportItem[]>()
  for (const s of supports)
    for (const f of targetFaces(s.target)) heldBy.set(f, [...(heldBy.get(f) ?? []), s])
  const now = holdsWords(supports, geometry)
  const missing = expected.flatMap(({ hold, region }): Problem[] => {
    const faces = [...region.faces]
    const where = regionWords(geometry, region)
    const unheld = faces.filter((f) => !heldBy.has(f))
    if (unheld.length > 0) {
      const command: SuggestedFix = {
        cmd: "support.add",
        kind: hold.kind ?? "fixed",
        target: selectorJson(hold.on),
      }
      const part =
        unheld.length === faces.length
          ? "nothing holds it"
          : `${placeWords(geometry, unheld)} is not held`
      return [
        mismatch(
          "SupportMissing",
          `The request holds ${where}, but ${part}. ${now}`,
          `Hold it: ${commandText(command)}, and remove a support the request does not name with item.remove.`,
          { faces: unheld, command },
        ),
      ]
    }
    const kind = hold.kind
    if (kind === undefined) return []
    const other = [
      ...new Set(
        faces
          .filter((f) => !(heldBy.get(f) ?? []).some((s) => s.command.kind === kind))
          .flatMap((f) => heldBy.get(f) ?? []),
      ),
    ]
    if (other.length === 0) return []
    const command: SuggestedFix = { cmd: "support.add", kind, target: selectorJson(hold.on) }
    return [
      mismatch(
        "SupportKindMismatch",
        `The request holds ${where} ${kind}, but ${other.map((s) => `${itemLabel(s)} holds it ${s.command.kind}`).join(" and ")}.`,
        `Remove ${other.map((s) => commandText({ cmd: "item.remove", id: s.id })).join(", ")} and add ${commandText(command)}.`,
        { items: other.map((s) => s.id), faces, command },
      ),
    ]
  })
  const wanted = new Set(expected.flatMap(({ region }) => [...region.faces]))
  // A sliding support often models a symmetry plane or a face resting on something, which a
  // request seldom spells out: a warning, so it is seen but does not block the run. Fixed and
  // pinned supports are the request's own fixtures: an extra one is an error.
  const extra = supports.flatMap((s): Problem[] => {
    const faces = targetFaces(s.target)
    const outside = faces.filter((f) => !wanted.has(f))
    if (outside.length === 0) return []
    const remove: SuggestedFix = { cmd: "item.remove", id: s.id }
    const whole = outside.length === faces.length
    const extras = { items: [s.id], faces: outside, ...(whole ? { command: remove } : {}) }
    const where = placeWords(geometry, outside)
    if (SUPPORT_STUDY[s.command.kind].extraIsWarning) {
      return [
        mismatch(
          "SupportUnexpected",
          `Not in the request: a sliding support on ${where} (${itemLabel(s)}). Fine for a symmetry plane or contact; remove it if it isn't meant to restrain.`,
          whole
            ? `Keep it if it models symmetry or contact; otherwise remove it: ${commandText(remove)}.`
            : "Keep it if it models symmetry or contact; otherwise re-target it with item.update.",
          extras,
          "warning",
        ),
      ]
    }
    return [
      mismatch(
        "SupportUnexpected",
        `${itemLabel(s)} holds ${where} ${s.command.kind}, which the request does not hold.`,
        whole
          ? `Remove it if the request does not mean it: ${commandText(remove)}.`
          : "Re-target it with item.update to the faces the request holds.",
        extras,
      ),
    ]
  })
  return [...missing, ...extra]
}

/** The faces a request's selector names, or the selector's own error, saying where it was. */
const resolveRegion = (
  study: Study,
  geometry: LoadedGeometry,
  selector: Selector,
  path: string,
): Result.Result<Region, LoadpathError> =>
  Result.mapBoth(resolveSelector(selector, { geometry, selections: study.selections }), {
    onFailure: (e) => withMessage(e, `expect.${path}: ${e.message}`),
    onSuccess: (members) => ({
      selector,
      faces: new Set(members.flatMap((m) => m.faces.map((f) => f.id))),
    }),
  })

/** Resolve every region the request names, or the first that does not resolve. */
const resolveAll = <A, B>(
  items: readonly A[],
  f: (a: A, i: number) => Result.Result<B, LoadpathError>,
): Result.Result<readonly B[], LoadpathError> => {
  const out: B[] = []
  for (const [i, a] of items.entries()) {
    const r = f(a, i)
    if (Result.isFailure(r)) return Result.fail(r.failure)
    out.push(r.success)
  }
  return Result.succeed(out)
}

/**
 * Every way the setup differs from the request. Fails only when a region the request names does
 * not resolve on the part (the selector's own error). Without a loaded part, regions are not
 * compared: the check already says NoGeometry.
 */
export const expectationProblems = (
  study: Study,
  expected: Expectations,
): Result.Result<readonly Problem[], LoadpathError> => {
  const geometry = loadedGeometry(study)
  const region = (selector: Selector | undefined, path: string) =>
    selector === undefined || geometry === null
      ? Result.succeed(null)
      : resolveRegion(study, geometry, selector, path)
  const loads = resolveAll(expected.loads ?? [], (load, i) =>
    Result.map(region("on" in load ? load.on : undefined, `loads[${i}].on`), (r): ExpectedAt => ({
      load,
      region: r,
    })),
  )
  if (Result.isFailure(loads)) return Result.fail(loads.failure)
  const held = resolveAll(expected.held ?? [], (hold, i) =>
    Result.map(region(hold.on, `held[${i}].on`), (r) => ({ hold, region: r })),
  )
  if (Result.isFailure(held)) return Result.fail(held.failure)
  return Result.succeed([
    ...(expected.material === undefined ? [] : materialProblems(study, expected.material)),
    ...(expected.held === undefined || geometry === null
      ? []
      : supportProblems(
          study,
          geometry,
          held.success.flatMap((h) => (h.region === null ? [] : [{ ...h, region: h.region }])),
        )),
    ...(expected.loads === undefined ? [] : loadProblems(study, loads.success)),
    ...criteriaProblems(study, expected),
  ])
}

/** study.check: the pre-solve checks, then the request's mismatches, and the setup in words. */
export const checkAgainst = (
  study: Study,
  expected: Expectations | undefined,
): Result.Result<StudyChecked, LoadpathError> =>
  Result.map(
    expected === undefined ? Result.succeed([]) : expectationProblems(study, expected),
    (mismatches) => ({ problems: [...checkStudy(study), ...mismatches], intent: intentOf(study) }),
  )
