import { OUTCOME_WORDS } from "./compare"
import { formatFactor, formatNumber } from "./format"
import type { RunRecord, VerdictDiff, VerdictOutcome } from "./results"

/*
 * The verdict diff: how a run's verdict differs from the run before it, in one paragraph. The
 * study_run and results_summary replies, the app's results panel and activity feed, and the
 * report all print the text this builds, so they say it the same way.
 */

/** A part's mass as people say it: "182 g", "2.46 kg", "1.23 t". */
export const massText = (kg: number): string => {
  if (kg < 1) return `${formatNumber(kg * 1000, 3)} g`
  if (kg >= 1000) return `${formatNumber(kg / 1000, 3)} t`
  return `${formatNumber(kg, 3)} kg`
}

/** The quality badge as the trust it gives, lower case for the middle of a sentence. */
const TRUST_WORDS: { readonly [B in RunRecord["trust"]]: string } = {
  green: "trusted",
  amber: "trusted with caveats",
  red: "not trusted",
}

const lower = (outcome: VerdictOutcome): string => OUTCOME_WORDS[outcome].toLowerCase()

/** Outcomes that are no verdict: there is no verb to say "now" or "still" with. */
const UNJUDGED: ReadonlySet<VerdictOutcome> = new Set(["unchecked", "refused"])

/** "now fails", "still holds", "no longer yields"; null when neither run gave a verdict. */
const outcomePhrase = (from: VerdictOutcome, to: VerdictOutcome): string | null => {
  if (UNJUDGED.has(to)) return UNJUDGED.has(from) ? null : `no longer ${lower(from)}`
  return from === to ? `still ${lower(to)}` : `now ${lower(to)}`
}

/** "2 → 3" when the number changed, else "2"; null when neither run has one. */
const pair = (
  from: number | null,
  to: number | null,
  format: (v: number) => string,
): string | null => {
  if (to === null) return from === null ? null : `${format(from)} → none`
  if (from === null || format(from) === format(to)) return format(to)
  return `${format(from)} → ${format(to)}`
}

const verdictSentence = (previous: RunRecord, current: RunRecord): string => {
  const p = previous.safetyFactor
  const c = current.safetyFactor
  if (p === null || c === null) {
    return previous.outcome === current.outcome
      ? `Still ${lower(current.outcome)}.`
      : `${OUTCOME_WORDS[previous.outcome]} before, ${lower(current.outcome)} now.`
  }
  const numbers =
    formatFactor(p) === formatFactor(c)
      ? `${formatFactor(c)}, unchanged`
      : `${formatFactor(p)} → ${formatFactor(c)}`
  const target = pair(previous.target, current.target, (v) => formatNumber(v))
  const outcome = outcomePhrase(previous.outcome, current.outcome)
  return `Safety factor ${numbers}${target === null ? "" : ` (target ${target})`}${outcome === null ? "" : `: ${outcome}`}.`
}

/** Only when a displacement limit judges the run: otherwise the stress verdict says it all. */
const displacementSentence = (previous: RunRecord, current: RunRecord): string | null => {
  const limit = current.displacementLimit
  if (limit === null || current.displacement === null) return null
  const numbers = pair(previous.displacement, current.displacement, (v) => formatNumber(v, 3))
  return `Displacement ${numbers ?? ""} mm (limit ${formatNumber(limit)} mm).`
}

/** "the steel strip, at the corner of the base" on a part of several bodies, else the place. */
const placeOf = (run: RunRecord, place: string): string =>
  run.body === undefined ? place : `${run.body}, at ${place}`

/** The weakest spot and its body, as one key: a move to another body is a move. */
const weakestKey = (run: RunRecord): string | null =>
  run.weakest === null ? null : `${run.body ?? ""}|${run.weakest}`

const weakestSentence = (previous: RunRecord, current: RunRecord): string | null => {
  if (previous.weakest === null || current.weakest === null) return null
  if (weakestKey(previous) === weakestKey(current))
    return current.body === undefined
      ? `The weakest spot is still at ${current.weakest}.`
      : `The weakest spot is still in ${placeOf(current, current.weakest)}.`
  const pause = previous.body === undefined ? "" : ","
  return `The weakest spot moved from ${placeOf(previous, previous.weakest)}${pause} to ${placeOf(current, current.weakest)}.`
}

const massSentence = (previous: RunRecord, current: RunRecord): string | null => {
  if (previous.massKg === null || current.massKg === null) return null
  const from = massText(previous.massKg)
  const to = massText(current.massKg)
  return from === to ? `Mass unchanged (${to}).` : `Mass ${from} → ${to}.`
}

/** "Connections: the root half and the tip half bonded → apart." when a pair's joint changed. */
const connectionSentence = (previous: RunRecord, current: RunRecord): string | null => {
  const before = new Map((previous.connections ?? []).map((c) => [c.between, c.kind]))
  const changed = (current.connections ?? []).flatMap((c) => {
    const was = before.get(c.between)
    return was === undefined || was === c.kind ? [] : [`${c.between} ${was} → ${c.kind}`]
  })
  return changed.length === 0 ? null : `Connections: ${changed.join("; ")}.`
}

const trustSentence = (previous: RunRecord, current: RunRecord): string =>
  previous.trust === current.trust
    ? `Trust: unchanged (${TRUST_WORDS[current.trust]}).`
    : `Trust: ${TRUST_WORDS[previous.trust]} → ${TRUST_WORDS[current.trust]}.`

/** The diff as one line after the verdict: replies, the report and the activity feed print it. */
export const diffLine = (d: VerdictDiff): string =>
  `Since the previous run${d.partChanged ? " (the part changed)" : ""}: ${d.text}`

/** `current` against `previous`, the run before it. */
export const verdictDiff = (previous: RunRecord, current: RunRecord): VerdictDiff => {
  const sentences = [
    verdictSentence(previous, current),
    connectionSentence(previous, current),
    displacementSentence(previous, current),
    weakestSentence(previous, current),
    massSentence(previous, current),
    trustSentence(previous, current),
  ].filter((s) => s !== null)
  return {
    text: sentences.join(" "),
    previous,
    current,
    partChanged: previous.part?.sha256 !== current.part?.sha256,
    outcomeChanged: previous.outcome !== current.outcome,
    weakestMoved:
      weakestKey(previous) !== null &&
      weakestKey(current) !== null &&
      weakestKey(previous) !== weakestKey(current),
  }
}
