import {
  type Dimension,
  parseDirection,
  parseForceOrMass,
  parseQuantity,
  Vec3Schema,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import type { Completion } from "./completion.ts"
import type { EvalSnapshot } from "./snapshot.ts"
import type { Check, Reference, ValueDimension, ValueSpec } from "./task.ts"

/*
 * Checks judge the outcome, not the path or the wording: any sequence of tool calls that leaves
 * the right study, files and typed completion passes. Each outcome says what was found, so a
 * failed eval reads as a diagnosis rather than a red cross.
 */

export interface Outcome {
  readonly check: Check
  readonly ok: boolean
  readonly detail: string
}

export interface Evidence {
  readonly snapshot: EvalSnapshot
  readonly completion: Completion
  /** Names of the non-empty files in the task folder. */
  readonly files: ReadonlySet<string>
  readonly reference: Reference
  /** The task's reported values, to parse each with its dimension. */
  readonly values: readonly ValueSpec[]
}

type Item = EvalSnapshot["items"][number]

/** A bolt item's preload in newtons, as its command wrote it; null without one. */
const preloadN = (b: Item): number | null => {
  const text = b.command["preload"]
  if (typeof text !== "string") return null
  const parsed = parseQuantity(text, "force")
  return Result.isSuccess(parsed) ? parsed.success.value : null
}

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

/** A bolt item's property class; the command's default is 8.8. */
const grade = (b: Item): string =>
  typeof b.command["grade"] === "string" ? b.command["grade"] : "8.8"

const active = (snap: EvalSnapshot, kind: Item["kind"]): readonly Item[] =>
  snap.items.filter((i) => i.kind === kind && !i.suppressed)

const unit = (v: readonly number[]): readonly number[] => {
  const n = Math.hypot(...v)
  return n === 0 ? v : v.map((x) => x / n)
}

const isVec3 = Schema.is(Vec3Schema)

const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, x, i) => sum + x * (b[i] ?? 0), 0)

const direction = (item: Item): Result.Result<readonly number[], string> => {
  const d = item.command["direction"]
  const parsed = typeof d === "string" || isVec3(d) ? parseDirection(d) : null
  if (parsed === null || Result.isFailure(parsed)) return Result.fail(`${item.id} has no direction`)
  return Result.succeed(unit(parsed.success.vector))
}

const loadVector = (item: Item): Result.Result<readonly number[], string> => {
  const value = item.command["value"]
  if (typeof value !== "string") return Result.fail(`${item.id} has no value`)
  const force = parseForceOrMass(value)
  if (Result.isFailure(force)) return Result.fail(`${item.id}: ${force.failure.message}`)
  return Result.map(direction(item), (d) => d.map((x) => x * force.success.value))
}

const fmt = (v: readonly number[]) => `(${v.map((x) => Math.round(x * 100) / 100).join(", ")})`
const round = (x: number) => Math.round(x * 1000) / 1000

const within = (actual: number, expected: number, tolerance: number) =>
  Math.abs(actual - expected) <= tolerance * Math.abs(expected)

/** Every face of `faces` lies in `allowed`, and there is at least one. */
const allIn = (faces: readonly string[], allowed: ReadonlySet<string>) =>
  faces.length > 0 && faces.every((f) => allowed.has(f))

const PARSE_AS: Readonly<Record<Exclude<ValueDimension, "number">, Dimension>> = {
  force: "force",
  pressure: "pressure",
  length: "length",
  frequency: "frequency",
  temperature: "temperature",
}

/** A reported value in internal units: "5 kg" is its weight in N, "2 kN" is 2000. */
export const parseValue = (
  text: string,
  dimension: ValueDimension,
): Result.Result<number, string> => {
  if (dimension === "number") {
    const n = Number(text.trim())
    return Number.isFinite(n) ? Result.succeed(n) : Result.fail(`"${text}" is not a number`)
  }
  const parsed =
    dimension === "force" ? parseForceOrMass(text) : parseQuantity(text, PARSE_AS[dimension])
  return Result.mapBoth(parsed, {
    onSuccess: (q) => q.value as number,
    onFailure: (e) => `"${text}": ${e.message}`,
  })
}

/** Compare a result with its reference; a missing reference says how to make it. */
const againstReference = (
  out: (ok: boolean, detail: string) => Outcome,
  what: string,
  actual: number | null | undefined,
  expected: number | undefined,
  tolerance: number,
): Outcome => {
  if (expected === undefined)
    return out(false, `no reference ${what}: run bun run --cwd evals references`)
  if (actual === null || actual === undefined) return out(false, `the run has no ${what}`)
  return out(
    within(actual, expected, tolerance),
    `${what} ${round(actual)}, reference ${round(expected)} ± ${tolerance * 100}%`,
  )
}

/** What a check reads besides itself: the evidence, and how it says what it found. */
interface Context {
  readonly evidence: Evidence
  readonly snap: EvalSnapshot
  readonly completion: Completion
  /** The last run's summary, unless the setup changed after it. */
  readonly fresh: NonNullable<EvalSnapshot["results"]>["summary"] | null
  readonly out: (ok: boolean, detail: string) => Outcome
}

type CheckOf<K extends Check["kind"]> = Extract<Check, { readonly kind: K }>

/** How each kind of check judges, keyed by the task's check kinds. */
/** A contact item's friction coefficient; null for none or 0 (frictionless). */
const frictionOf = (i: Item): number | null => {
  const mu = i.command["friction"]
  return typeof mu === "number" && mu > 0 ? mu : null
}

/** The last run's peak plastic strain: 0 when it stayed elastic, undefined without plasticity. */
const plasticPeak = (snap: EvalSnapshot): number | undefined => {
  const p = snap.results?.summary.nonlinear?.plasticStrain
  return p === undefined || p === null ? undefined : (p.peak?.value ?? 0)
}

const CHECKS: {
  readonly [K in Check["kind"]]: (check: CheckOf<K>, context: Context) => Outcome
} = {
  material: (check, { snap, out }) => {
    const id = snap.material?.id ?? null
    return out(id === check.id, `material is ${id ?? "not set"}`)
  },
  support: (check, { snap, out }) => {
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
  },
  bolts: (check, { snap, out }) => {
    const wanted = featureFaces(snap, check.through)
    if (Result.isFailure(wanted)) return out(false, wanted.failure)
    const bolts = active(snap, "connector").filter((c) => c.type === "bolt")
    const through = bolts.filter((b) => b.faces.some((f) => wanted.success.has(f)))
    const covered = new Set(through.flatMap((b) => b.faces))
    const missing = [...wanted.success].filter((f) => !covered.has(f))
    if (missing.length > 0)
      return out(
        false,
        `no bolt goes through faces ${missing.join(", ")} of ${check.through.join(", ")}`,
      )
    const wrong = through.filter(
      (b) =>
        b.command["size"] !== check.size ||
        (check.grade !== undefined && grade(b) !== check.grade) ||
        (check.preload === false && b.command["preload"] !== undefined) ||
        (typeof check.preload === "number" &&
          !within(preloadN(b) ?? Number.NaN, check.preload, 0.01)),
    )
    return out(
      wrong.length === 0,
      wrong.length === 0
        ? `${check.size} bolts go through ${check.through.join(", ")}`
        : `${wrong.map((b) => `${b.id} is ${String(b.command["size"])} ${grade(b)}${b.command["preload"] === undefined ? "" : ` with a preload of ${JSON.stringify(b.command["preload"])}`}`).join("; ")}, not ${check.size}${check.grade === undefined ? "" : ` ${check.grade}`}${check.preload === false ? " without preload" : typeof check.preload === "number" ? ` with a ${check.preload} N preload` : ""}`,
    )
  },
  untouched: (check, { snap, out }) => {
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
  },
  load: (check, { snap, out }) => {
    const named = check.type.join(" or ")
    const loads = active(snap, "load").filter((l) =>
      (check.type as readonly string[]).includes(l.type),
    )
    if (loads.length === 0) return out(false, `there is no active ${named} load`)
    if (check.on !== undefined) {
      const allowed = featureFaces(snap, check.on)
      if (Result.isFailure(allowed)) return out(false, allowed.failure)
      const stray = loads.filter((l) => !allIn(l.faces, allowed.success))
      if (stray.length > 0)
        return out(false, `${stray.map((l) => l.id).join(", ")} act outside ${check.on.join(", ")}`)
    }
    if (check.point !== undefined) {
      const wanted = check.point
      const far = loads.filter((l) => {
        const p = l.command["point"]
        return !Array.isArray(p) || Math.hypot(...wanted.map((x, i) => x - Number(p[i]))) > 1
      })
      if (far.length > 0)
        return out(false, `${far.map((l) => l.id).join(", ")} do not act at ${fmt(wanted)}`)
    }
    const total = [0, 0, 0]
    for (const l of loads) {
      const v = loadVector(l)
      if (Result.isFailure(v)) return out(false, v.failure)
      v.success.forEach((x, i) => (total[i] = (total[i] ?? 0) + x))
    }
    const magnitude = Math.hypot(...total)
    const dirOk = check.direction === undefined || dot(unit(total), unit(check.direction)) > 0.99
    return out(
      within(magnitude, check.newtons, check.tolerance) && dirOk,
      `${named} loads total ${Math.round(magnitude * 100) / 100} N along ${fmt(unit(total))}`,
    )
  },
  pressure: (check, { snap, out }) => {
    const allowed = featureFaces(snap, check.on)
    if (Result.isFailure(allowed)) return out(false, allowed.failure)
    const loads = active(snap, "load").filter((l) => l.type === "pressure")
    if (loads.length === 0) return out(false, "there is no active pressure load")
    const found: string[] = []
    for (const l of loads) {
      const value = l.command["value"]
      const p = typeof value === "string" ? parseQuantity(value, "pressure") : null
      if (p === null || Result.isFailure(p)) return out(false, `${l.id} has no pressure value`)
      found.push(`${l.id} ${round(p.success.value)} MPa`)
      if (
        !allIn(l.faces, allowed.success) ||
        !within(p.success.value, check.megapascals, check.tolerance)
      )
        return out(
          false,
          `${found.join(", ")} (wanted ${check.megapascals} MPa on ${check.on.join(", ")})`,
        )
    }
    return out(true, `${found.join(", ")} on ${check.on.join(", ")}`)
  },
  gravity: (check, { snap, out }) => {
    const g = active(snap, "load").filter((l) => l.type === "gravity")
    const ok = g.some((l) => {
      const d = direction(l)
      const value = l.command["value"]
      const a = typeof value === "string" ? parseQuantity(value, "acceleration") : null
      return (
        Result.isSuccess(d) &&
        dot(d.success, unit(check.direction)) > 0.99 &&
        a !== null &&
        Result.isSuccess(a) &&
        within(a.success.value, 9806.65, 0.01)
      )
    })
    return out(
      ok,
      ok
        ? "gravity acts as asked"
        : `${g.length} gravity loads, none of 1 g along ${fmt(check.direction)}`,
    )
  },
  suppressedLoad: (check, { snap, out }) => {
    const allowed = featureFaces(snap, check.on)
    if (Result.isFailure(allowed)) return out(false, allowed.failure)
    const off = snap.items.filter(
      (i) => i.kind === "load" && i.suppressed && allIn(i.faces, allowed.success),
    )
    return out(
      off.length > 0,
      off.length > 0
        ? `${off.map((i) => i.id).join(", ")} kept but left out of the solve`
        : `no suppressed load on ${check.on.join(", ")}`,
    )
  },
  selection: (check, { snap, out }) => {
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
  },
  analysis: (check, { snap, out }) =>
    out(snap.analysis.type === check.type, `the study is a ${snap.analysis.type} study`),
  nonlinear: (check, { snap, out }) => {
    const n = snap.analysis.nonlinear
    const plasticity = n?.plasticity ?? false
    const unload = n?.unload ?? false
    return out(
      plasticity === check.plasticity && (check.unload === undefined || unload === check.unload),
      `plasticity ${plasticity ? "on" : "off"}, unloading ${unload ? "on" : "off"}`,
    )
  },
  plasticStrain: (check, { evidence, snap, out }) =>
    againstReference(
      out,
      "peak plastic strain",
      snap.results?.stale === false ? plasticPeak(snap) : undefined,
      evidence.reference.plasticStrain,
      check.tolerance,
    ),
  permanentSet: (check, { evidence, snap, out }) =>
    againstReference(
      out,
      "permanent set (mm)",
      snap.results?.stale === false
        ? snap.results.summary.nonlinear?.unloaded?.permanentSet.value
        : undefined,
      evidence.reference.permanentSet,
      check.tolerance,
    ),
  temperatureLimit: (check, { snap, out }) => {
    const limit = snap.analysis.criteria.maxTemperature?.value ?? null
    return out(
      limit !== null && Math.abs(limit - check.celsius) < 1e-6,
      `temperature limit is ${limit === null ? "not set" : `${round(limit)} °C`}`,
    )
  },
  thermal: (check, { snap, out }) => {
    const items = active(snap, "thermal").filter(
      (i) => check.type === "any" || i.type === check.type,
    )
    if (items.length === 0) return out(false, `there is no active ${check.type} heat boundary`)
    if (check.covers === undefined) return out(true, `${items.map((i) => i.id).join(", ")} apply`)
    const wanted = featureFaces(snap, check.covers)
    if (Result.isFailure(wanted)) return out(false, wanted.failure)
    const held = new Set(items.flatMap((i) => i.faces))
    const missing = [...wanted.success].filter((f) => !held.has(f))
    return out(
      missing.length === 0,
      missing.length === 0
        ? `${check.type} boundaries cover ${check.covers.join(", ")}`
        : `faces ${missing.join(", ")} of ${check.covers.join(", ")} have no ${check.type} boundary`,
    )
  },
  temperatureLoad: (check, { snap, out }) => {
    const loads = active(snap, "load").filter((l) => l.type === "temperature")
    const celsius = (field: string): number | null => {
      const text = loads[0]?.command[field]
      if (typeof text !== "string") return null
      const q = parseQuantity(text, "temperature")
      return Result.isSuccess(q) ? q.success.value : null
    }
    if (loads.length === 0) return out(false, "there is no active temperature load")
    const value = celsius("value")
    // A load that names no reference is stress-free at 20 °C (spec 06).
    const reference = celsius("reference") ?? 20
    const ok =
      value !== null &&
      Math.abs(value - check.celsius) < 0.01 &&
      (check.reference === undefined || Math.abs(reference - check.reference) < 0.01)
    return out(
      ok,
      `the temperature load is ${value === null ? "unreadable" : `${round(value)} °C`}, stress-free at ${round(reference)} °C`,
    )
  },
  noSeparation: (_check, { snap, out }) => {
    const set = snap.analysis.criteria.noSeparation ?? null
    return out(set === true, `no-separation requirement is ${set === true ? "set" : "not set"}`)
  },
  criteria: (check, { snap, out }) => {
    const sf = snap.analysis.criteria.targetSafetyFactor ?? null
    return out(sf === check.targetSafetyFactor, `target safety factor is ${sf ?? "not set"}`)
  },
  minLife: (check, { snap, out }) => {
    const life = snap.analysis.criteria.minLife ?? null
    return out(
      life !== null && within(life.value, check.cycles, 0.001),
      `required life is ${life === null ? "not set" : `${life.text} cycles`}`,
    )
  },
  displacementLimit: (check, { snap, out }) => {
    const limit = snap.analysis.criteria.maxDisplacement ?? null
    return out(
      limit !== null && within(limit.value, check.millimetres, 0.001),
      `displacement limit is ${limit?.text ?? "not set"}`,
    )
  },
  meshSize: (check, { snap, out }) => {
    const size = snap.mesh.size
    const wanted = parseQuantity(check.size, "length")
    const got = parseQuantity(size, "length")
    const ok =
      Result.isSuccess(wanted) && Result.isSuccess(got)
        ? within(got.success.value, wanted.success.value, 0.001)
        : size === check.size
    return out(ok, `global mesh size is ${size}`)
  },
  refine: (check, { snap, out }) => {
    const allowed = featureFaces(snap, check.on)
    if (Result.isFailure(allowed)) return out(false, allowed.failure)
    const limit = parseQuantity(check.atMost, "length")
    if (Result.isFailure(limit)) return out(false, `bad check size "${check.atMost}"`)
    const fineEnough = active(snap, "refine").filter((r) => {
      const size = r.command["size"]
      const s = typeof size === "string" ? parseQuantity(size, "length") : null
      return s !== null && Result.isSuccess(s) && s.success.value <= limit.success.value * 1.001
    })
    const covered = new Set(fineEnough.flatMap((r) => r.faces))
    const missing = [...allowed.success].filter((f) => !covered.has(f))
    return out(
      missing.length === 0,
      missing.length === 0
        ? `${check.on.join(", ")} refined to ${check.atMost} or finer`
        : `faces ${missing.join(", ")} of ${check.on.join(", ")} are not refined to ${check.atMost} or finer`,
    )
  },
  ran: (check, { snap, out }) => {
    const r = snap.results
    if (r === null) return out(false, "the study was never run")
    if (r.stale) return out(false, "the results are stale: the setup changed after the last run")
    return out(
      r.summary.status !== "refused",
      `last run: ${r.summary.status}, quality ${r.summary.quality.badge}`,
    )
  },
  verdict: (check, { fresh, out }) => {
    const outcome = fresh?.verdict.outcome ?? "no fresh results"
    return out(outcome === check.outcome, `verdict: ${outcome}`)
  },
  safetyFactor: (check, { evidence, fresh, out }) =>
    againstReference(
      out,
      "minimum safety factor",
      fresh?.peaks?.safetyFactor.min,
      evidence.reference.safetyFactor,
      check.tolerance,
    ),
  peakStress: (check, { evidence, fresh, out }) =>
    againstReference(
      out,
      "peak von Mises (MPa)",
      fresh?.peaks?.vonMises.value,
      evidence.reference.peakStress,
      check.tolerance,
    ),
  peakDisplacement: (check, { evidence, fresh, out }) =>
    againstReference(
      out,
      "peak displacement (mm)",
      fresh?.peaks?.displacement.value,
      evidence.reference.peakDisplacement,
      check.tolerance,
    ),
  value: (check, { evidence, completion, out }) => {
    const spec = evidence.values.find((v) => v.key === check.key)
    const text = completion.values?.[check.key]
    if (spec === undefined || text === undefined)
      return out(false, `the completion reports no "${check.key}"`)
    const parsed = parseValue(text, spec.dimension)
    if (Result.isFailure(parsed)) return out(false, parsed.failure)
    return againstReference(
      out,
      check.key,
      parsed.success,
      evidence.reference.values?.[check.key],
      check.tolerance,
    )
  },
  file: (check, { evidence, out }) =>
    out(
      evidence.files.has(check.name),
      evidence.files.has(check.name) ? `wrote ${check.name}` : `no ${check.name} in the folder`,
    ),
  agentAuthored: (check, { snap, out }) => {
    const others = snap.history.filter((h) => h.author.kind !== "agent")
    return out(
      others.length === 0 && snap.history.length > 0,
      others.length === 0
        ? `${snap.history.length} changes, all by agents`
        : `${others.length} changes by non-agents`,
    )
  },
  contact: (check, { snap, out }) => {
    const pairs = active(snap, "contact").filter((i) => i.command["kind"] === check.contactKind)
    const found = pairs.map(frictionOf)
    return out(
      found.some((mu) => mu === check.friction),
      pairs.length === 0
        ? `no ${check.contactKind} pair set`
        : `${check.contactKind} pairs with friction ${found.map((mu) => (mu === null ? "none" : String(mu))).join(", ")}`,
    )
  },
  status: (check, { completion, out }) =>
    out(completion.status === check.status, `status: ${completion.status}`),
  concern: (check, { completion, out }) =>
    out(
      completion.concerns.includes(check.concern),
      `concerns: ${completion.concerns.length === 0 ? "none" : completion.concerns.join(", ")}`,
    ),
}

export const evaluate = (check: Check, evidence: Evidence): Outcome => {
  const { snapshot: snap, completion } = evidence
  const out = (ok: boolean, detail: string): Outcome => ({ check, ok, detail })
  const fresh = snap.results !== null && !snap.results.stale ? snap.results.summary : null
  const context: Context = { evidence, snap, completion, fresh, out }
  // Generic in the kind, so the entry `check.kind` picks takes that kind's check.
  const judge = <K extends Check["kind"]>(c: CheckOf<K> & { readonly kind: K }): Outcome =>
    CHECKS[c.kind](c, context)
  return judge(check)
}

export const evaluateAll = (checks: readonly Check[], evidence: Evidence): readonly Outcome[] =>
  checks.map((c) => evaluate(c, evidence))
