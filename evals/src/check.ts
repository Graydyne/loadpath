import { parseDirection, parseForceOrMass } from "@loadpath/contracts"
import { Result } from "effect"
import type { EvalSnapshot } from "./snapshot.ts"
import type { Check } from "./task.ts"

/*
 * Checks judge the outcome, not the path: any sequence of tool calls that leaves the right study
 * and a faithful answer passes. Each outcome says what was found, so a failed eval reads as a
 * diagnosis rather than a red cross.
 */

export interface Outcome {
  readonly check: Check
  readonly ok: boolean
  readonly detail: string
}

export interface Evidence {
  readonly snapshot: EvalSnapshot
  /** The agent's final message to the user. */
  readonly answer: string
}

type Item = EvalSnapshot["items"][number]

const featureFaces = (
  snap: EvalSnapshot,
  names: readonly string[],
): Result.Result<ReadonlySet<string>, string> => {
  if (snap.geometry.status !== "loaded") return Result.fail("no geometry was imported")
  const faces = new Set<string>()
  for (const name of names) {
    if (/^f\d+$/.test(name)) {
      faces.add(name)
      continue
    }
    const feature = snap.geometry.features.find((f) => f.name === name)
    if (feature === undefined) return Result.fail(`the part has no feature "${name}"`)
    for (const f of feature.faces) faces.add(f)
  }
  return Result.succeed(faces)
}

const active = (snap: EvalSnapshot, kind: Item["kind"]): readonly Item[] =>
  snap.items.filter((i) => i.kind === kind && !i.suppressed)

const unit = (v: readonly number[]): readonly number[] => {
  const n = Math.hypot(...v)
  return n === 0 ? v : v.map((x) => x / n)
}

const loadVector = (item: Item): Result.Result<readonly [number, number, number], string> => {
  const value = item.command["value"]
  const direction = item.command["direction"]
  if (typeof value !== "string") return Result.fail(`${item.id} has no value`)
  const force = parseForceOrMass(value)
  if (Result.isFailure(force)) return Result.fail(`${item.id}: ${force.failure.message}`)
  const dir =
    typeof direction === "string" || (Array.isArray(direction) && direction.length === 3)
      ? parseDirection(direction as string | [number, number, number])
      : null
  if (dir === null || Result.isFailure(dir)) return Result.fail(`${item.id} has no direction`)
  const [x = 0, y = 0, z = 0] = unit(dir.success.vector)
  const n = force.success.value
  return Result.succeed([x * n, y * n, z * n])
}

const fmt = (v: readonly number[]) => `(${v.map((x) => Math.round(x * 100) / 100).join(", ")})`

export const evaluate = (check: Check, { snapshot: snap, answer }: Evidence): Outcome => {
  const out = (ok: boolean, detail: string): Outcome => ({ check, ok, detail })
  switch (check.kind) {
    case "material": {
      const id = snap.material?.id ?? null
      return out(id === check.id, `material is ${id ?? "not set"}`)
    }
    case "support": {
      const wanted = featureFaces(snap, check.covers)
      if (Result.isFailure(wanted)) return out(false, wanted.failure)
      const held = new Set(
        active(snap, "support")
          .filter((s) => check.type === "any" || s.type === check.type)
          .flatMap((s) => s.faces),
      )
      const missing = [...wanted.success].filter((f) => !held.has(f))
      return out(
        missing.length === 0,
        missing.length === 0
          ? `${check.type} supports hold ${check.covers.join(", ")}`
          : `faces ${missing.join(", ")} of ${check.covers.join(", ")} have no ${check.type} support`,
      )
    }
    case "untouched": {
      const faces = featureFaces(snap, check.features)
      if (Result.isFailure(faces)) return out(false, faces.failure)
      const touching = [...active(snap, "support"), ...active(snap, "load")].filter((i) =>
        i.faces.some((f) => faces.success.has(f)),
      )
      return out(
        touching.length === 0,
        touching.length === 0
          ? `nothing is applied to ${check.features.join(", ")}`
          : `${touching.map((i) => i.id).join(", ")} touch ${check.features.join(", ")}`,
      )
    }
    case "load": {
      const types: readonly string[] = typeof check.type === "string" ? [check.type] : check.type
      const named = types.join(" or ")
      const loads = active(snap, "load").filter((l) => types.includes(l.type))
      if (loads.length === 0) return out(false, `there is no active ${named} load`)
      if (check.on !== undefined) {
        const allowed = featureFaces(snap, check.on)
        if (Result.isFailure(allowed)) return out(false, allowed.failure)
        const stray = loads.filter(
          (l) => l.faces.length === 0 || l.faces.some((f) => !allowed.success.has(f)),
        )
        if (stray.length > 0) {
          return out(
            false,
            `${stray.map((l) => l.id).join(", ")} act outside ${check.on.join(", ")}`,
          )
        }
      }
      const total = [0, 0, 0]
      for (const l of loads) {
        const v = loadVector(l)
        if (Result.isFailure(v)) return out(false, v.failure)
        v.success.forEach((x, i) => (total[i] = (total[i] ?? 0) + x))
      }
      const magnitude = Math.hypot(...total)
      const sizeOk = Math.abs(magnitude - check.newtons) <= check.tolerance * check.newtons
      const dirOk =
        check.direction === undefined ||
        unit(total).reduce((sum, x, i) => sum + x * (unit(check.direction ?? [])[i] ?? 0), 0) > 0.99
      return out(
        sizeOk && dirOk,
        `${named} loads total ${Math.round(magnitude * 100) / 100} N along ${fmt(unit(total))}`,
      )
    }
    case "selection": {
      const wanted = featureFaces(snap, check.faces)
      if (Result.isFailure(wanted)) return out(false, wanted.failure)
      const set = snap.selections.find((s) => s.name === check.name)
      if (set === undefined) return out(false, `there is no named set "${check.name}"`)
      const held = new Set(set.members.flatMap((m) => m.faces))
      const missing = [...wanted.success].filter((f) => !held.has(f))
      const extra = [...held].filter((f) => !wanted.success.has(f))
      return out(
        missing.length === 0 && extra.length === 0,
        missing.length === 0 && extra.length === 0
          ? `"${check.name}" holds exactly ${check.faces.join(", ")}`
          : `"${check.name}" ${missing.length > 0 ? `misses ${missing.join(", ")}` : ""}${missing.length > 0 && extra.length > 0 ? " and " : ""}${extra.length > 0 ? `also holds ${extra.join(", ")}` : ""}`,
      )
    }
    case "criteria": {
      const sf = snap.analysis.criteria.targetSafetyFactor ?? null
      return out(sf === check.targetSafetyFactor, `target safety factor is ${sf ?? "not set"}`)
    }
    case "ran": {
      const r = snap.results
      if (r === null) return out(false, "the study was never run")
      if (r.stale) return out(false, "the results are stale: the setup changed after the last run")
      return out(
        r.summary.status !== "refused",
        `last run: ${r.summary.status}, quality ${r.summary.quality.badge}`,
      )
    }
    case "verdict": {
      const pass = snap.results?.summary.verdict.pass ?? null
      return out(pass === check.pass, `verdict pass = ${String(pass)}`)
    }
    case "agentAuthored": {
      const others = snap.history.filter((h) => h.author.kind !== "agent")
      return out(
        others.length === 0 && snap.history.length > 0,
        others.length === 0
          ? `${snap.history.length} changes, all by agents`
          : `${others.length} changes by non-agents`,
      )
    }
    case "answer": {
      const missing = check.mentions.filter((m) => !new RegExp(m, "i").test(answer))
      return out(
        missing.length === 0,
        missing.length === 0
          ? "the answer mentions everything"
          : `the answer lacks /${missing.join("/, /")}/`,
      )
    }
    case "quotesQuality": {
      const badge = snap.results?.summary.quality.badge
      if (badge === undefined) return out(false, "no results to quote")
      return out(new RegExp(`\\b${badge}\\b`, "i").test(answer), `the run was ${badge}`)
    }
  }
}

export const evaluateAll = (checks: readonly Check[], evidence: Evidence): readonly Outcome[] =>
  checks.map((c) => evaluate(c, evidence))
