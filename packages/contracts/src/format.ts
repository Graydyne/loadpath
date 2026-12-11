import { convert } from "./unit-table"
/*
 * The one place Loadpath turns a number into text: the app, the exported report, the server's
 * sentences, the solver's errors and the study's descriptions all print through here, so a value
 * reads the same wherever it appears. apps/web/test/format.test.ts bans toFixed, toPrecision and
 * Intl.NumberFormat everywhere else.
 *
 * Rules: a true minus sign (−), thousands grouped (26,001), trailing zeros trimmed, and never
 * exponent form: a big number is grouped digits (1,250,000), a tiny one plain decimals (0.0000312).
 * People read "1.25e6" next to "1,204" as a different kind of number (UI audit #8).
 */

const MINUS = "−"

const group = (int: string): string => int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
const trimZeros = (digits: string): string =>
  digits.includes(".") ? digits.replace(/\.?0+$/, "") : digits
const signOf = (v: number, body: string): string => (v < 0 && body !== "0" ? MINUS : "")

/**
 * `sig` significant digits (4 unless asked), trailing zeros trimmed, thousands grouped, a true
 * minus: 26001 → "26,001", 0.0886 → "0.0886", −51.03 → "−51.03", 1250000 → "1,250,000",
 * 0.0000312 → "0.0000312". Never exponent form. Not finite → "—".
 */
export function formatNumber(v: number, sig = 4): string {
  if (!Number.isFinite(v)) return "—"
  if (v === 0) return "0"
  const a = Math.abs(v)
  const magnitude = Math.floor(Math.log10(a))
  // From a million up (where exponent form used to start), round to the significant digits and
  // print the rest as zeros: 4,812,377 → 4,812,000. Below that every integer digit shows.
  const step = a >= 1e6 ? 10 ** Math.max(0, magnitude - sig + 1) : 1
  const rounded = step === 1 ? a : Math.round(a / step) * step
  // Below 1, as many decimals as reach `sig` significant digits (toFixed allows up to 100).
  const decimals = Math.min(100, Math.max(0, sig - 1 - magnitude))
  // toFixed writes plain digits below 1e21, beyond any physical quantity here.
  const [int = "", frac] = rounded.toFixed(decimals).split(".")
  const tail = frac === undefined ? "" : frac.replace(/0+$/, "")
  const body = `${group(int)}${tail ? `.${tail}` : ""}`
  return `${signOf(v, body)}${body}`
}

/**
 * A count of load cycles as people say it, to two figures (a fatigue life is never known closer):
 * "78,000", "1.2 million", "3 billion".
 */
export function cyclesText(n: number): string {
  if (n >= 1e9) return `${formatNumber(n / 1e9, 2)} billion`
  if (n >= 1e6) return `${formatNumber(n / 1e6, 2)} million`
  if (n < 100) return formatNumber(Math.round(n), 2)
  const step = 10 ** (Math.floor(Math.log10(n)) - 1)
  return formatNumber(Math.round(n / step) * step)
}

/**
 * A fatigue life as every surface says it: "about 1.2 million cycles", "more than 10 million
 * cycles", "no failure predicted"; null cycles and no cap: the run gave no life.
 */
export function lifeText(life: {
  readonly cycles: number | null
  readonly beyond: number | null
  readonly infinite: boolean
}): string {
  if (life.infinite) return "no failure predicted (below the endurance limit)"
  if (life.cycles !== null) return `about ${cyclesText(life.cycles)} cycles`
  if (life.beyond !== null) return `more than ${cyclesText(life.beyond)} cycles (end of the data)`
  return "no life"
}

/** A part's mass as people say it: "182 g", "2.46 kg", "1.23 t". */
export function massText(kg: number): string {
  if (kg < 1) return `${formatNumber(convert("mass", kg, "kg", "g"), 3)} g`
  if (kg >= 1000) return `${formatNumber(convert("mass", kg, "kg", "t"), 3)} t`
  return `${formatNumber(kg, 3)} kg`
}

/** A force as people say it: "350 N", "2.4 kN". */
export function forceText(n: number): string {
  return Math.abs(n) >= 1000
    ? `${formatNumber(convert("force", n, "N", "kN"), 3)} kN`
    : `${formatNumber(n, 3)} N`
}

/** A change in mass, in whole grams once it is a gram or more: "4 g", not "4.26 g". */
export function massChangeText(kg: number): string {
  const d = Math.abs(kg)
  const g = convert("mass", d, "kg", "g")
  return g >= 1 && d < 1 ? `${Math.round(g)} g` : massText(d)
}

/** A whole count with thousands grouped: 26001 → "26,001". */
/**
 * A number in a data file (results.list CSV) that programs read back: `sig` significant digits
 * (6 unless asked), trailing zeros trimmed, an ASCII minus and no grouping, so a comma is only
 * ever a separator. Never exponent form. Not finite → "".
 */
export function formatDataNumber(v: number, sig = 6): string {
  if (!Number.isFinite(v)) return ""
  if (v === 0) return "0"
  const magnitude = Math.floor(Math.log10(Math.abs(v)))
  const decimals = Math.min(100, Math.max(0, sig - 1 - magnitude))
  // Whole numbers longer than `sig` digits keep their place value: 1234567.89 → 1234570.
  const step = magnitude >= sig ? 10 ** (magnitude - sig + 1) : 1
  const a = step === 1 ? Math.abs(v) : Math.round(Math.abs(v) / step) * step
  const body = trimZeros(a.toFixed(decimals))
  return body === "0" ? "0" : `${v < 0 ? "-" : ""}${body}`
}

export const formatCount = (n: number): string => {
  const body = group(String(Math.round(Math.abs(n))))
  return `${signOf(n, body)}${body}`
}

/** "1 item", "2 items", "26,001 elements": the noun agrees with the count. */
export const plural = (
  n: number,
  forms: { readonly one: string; readonly other: string },
): string => `${formatCount(n)} ${n === 1 ? forms.one : forms.other}`

const factorDecimals = (a: number): number => (a < 10 ? 2 : a < 100 ? 1 : 0)

/**
 * A safety factor, as engineers write one: two decimals below 10 ("1.36"), one from 10 to 100
 * ("12.5"), whole above ("150", "1,241"). Rounding that crosses a band takes the next band's
 * form (9.999 → "10.0"). A factor that would round to zero keeps two significant digits.
 */
export function formatFactor(v: number): string {
  if (!Number.isFinite(v)) return "—"
  const a = Math.abs(v)
  const rounded = Number(a.toFixed(factorDecimals(a)))
  const decimals = factorDecimals(rounded)
  if (Number(a.toFixed(decimals)) === 0 && a > 0) return formatNumber(v, 2)
  const [int = "", frac] = a.toFixed(decimals).split(".")
  const body = `${group(int)}${frac === undefined ? "" : `.${frac}`}`
  return `${v < 0 && a > 0 ? MINUS : ""}${body}`
}

/**
 * A number in a machine key (a face fingerprint), not text for people: fixed decimals, an ASCII
 * minus, no grouping, and never "-0.0" (a value that rounds to zero has no sign).
 */
export const formatKey = (v: number, decimals: number): string => {
  const body = Math.abs(v).toFixed(decimals)
  return v < 0 && Number(body) !== 0 ? `-${body}` : body
}

/** A percentage with the digits that carry information: 0.0001 → "< 0.01%", 0.25 → "0.3%", 17.5 → "18%". */
export function formatPercent(v: number): string {
  const a = Math.abs(v)
  if (a === 0) return "0%"
  // Below a hundredth of a percent the digits are solver noise, not information.
  if (a < 0.01) return v < 0 ? `> ${MINUS}0.01%` : "< 0.01%"
  if (a < 1) return `${formatNumber(v, 1)}%`
  return `${formatCount(v)}%`
}

/** A signed change in percent: "+18%", "−3%". */
export const formatGrowth = (v: number): string =>
  `${v >= 0 ? "+" : MINUS}${formatPercent(Math.abs(v))}`

/**
 * A hot spot's von Mises on the convergence check's two meshes, MPa: "118 → 152 MPa when
 * refined". The evidence for a singularity, the same on the part, in the verdict, the summary
 * text and a PNG.
 */
export const formatRefinement = (s: { readonly first: number; readonly refined: number }): string =>
  `${formatNumber(s.first)} → ${singularStressText(s.refined)} when refined`

/*
 * A stress peak left out of the verdict (a singularity), as every surface says it: the viewport's
 * callout, the legend's hatch note and the verdict card all take the name and the number from the
 * summary's singularity record through these, never from the plotted field.
 */

/** What every surface calls it: "the edge of the fixed support". Older runs name its region. */
export const singularName = (s: { readonly name?: string; readonly region: string }): string =>
  s.name ?? s.region

/** Its stress, the refined mesh's local peak von Mises, as every surface prints it: "90.33 MPa". */
export const singularStressText = (refined: number): string => `${formatNumber(refined)} MPa`

/**
 * A number a command's quantity parser reads back: formatNumber's digits without the thousands
 * commas or the true minus, which are for people ("1,250 N" would not decode).
 */
export const commandNumber = (v: number, sig = 4): string =>
  formatNumber(v, sig).replaceAll(",", "").replace(MINUS, "-")

const COORDINATE_DECIMALS = 3

/**
 * A coordinate, length or vector component: rounded to 0.001 first, since below that it is
 * floating-point noise (a face at Z = 1e-13 is at Z = 0), then 4 significant digits.
 */
export const formatCoordinate = (c: number): string =>
  formatNumber(Number(c.toFixed(COORDINATE_DECIMALS)) + 0)

/**
 * The largest angle, in radians, between a unit vector and the one its printed digits give back:
 * each of three components off by half the last printed decimal (about 0.05°). A direction an
 * agent types from a reply is this close to the true one, so a check on a typed direction must
 * accept at least this much (test/direction-precision.test.ts).
 */
export const PRINTED_DIRECTION_ERROR = (Math.sqrt(3) * 0.5) / 10 ** COORDINATE_DECIMALS

/**
 * Whether the unit vector `v` is printed as the unit `axis` ("+Z", "Z") rather than as digits:
 * only when they are as close as printed digits could show (PRINTED_DIRECTION_ERROR), so an
 * axis printed as "Z" is Z to the same precision as one printed as (0.292, 0, 0.956).
 */
export const printsAsAxis = (v: readonly number[], axis: readonly number[]): boolean =>
  v.reduce((sum, c, i) => sum + c * (axis[i] ?? 0), 0) >= Math.cos(PRINTED_DIRECTION_ERROR)

/** A direction or other unitless vector: "(0.6, 0, −0.8)". */
export const formatVector = (v: readonly number[]): string =>
  `(${v.map(formatCoordinate).join(", ")})`

/** A point in millimetres: "(1.5, −2, 0) mm". */
export const formatPoint = (p: readonly number[]): string => `${formatVector(p)} mm`

/**
 * One format for a column of numbers (a reactions table): every value with the decimals that give
 * the largest 4 significant digits, so a column never mixes "0.4" with "0" and solver noise
 * prints as "0.0", never "3e−9". Grouped thousands, a true minus, never "−0.0".
 */
export function formatColumn(values: readonly number[]): (v: number) => string {
  const largest = Math.max(0, ...values.filter(Number.isFinite).map(Math.abs))
  const decimals = largest === 0 ? 0 : Math.min(9, Math.max(0, 3 - Math.floor(Math.log10(largest))))
  return (v) => {
    if (!Number.isFinite(v)) return "—"
    const [int = "", frac] = Math.abs(v).toFixed(decimals).split(".")
    const body = `${group(int)}${frac === undefined ? "" : `.${frac}`}`
    return `${v < 0 && Number(body.replace(/,/g, "")) !== 0 ? MINUS : ""}${body}`
  }
}

/** Unit words after which a four-digit number is a quantity, not a year: "1500 mm". */
const UNIT_AFTER = String.raw`(?=\s?(?:mm|cm|m|N|kN|MPa|GPa|kPa|Pa|psi|ksi|in|lbf|kg|g|s|elements|nodes)\b)`

/**
 * Tidy the numbers inside a sentence someone else wrote (the server, the solver, an agent):
 * exponent form is written out (1.25e6 → 1,250,000); integers of five or more digits, and
 * four-digit quantities followed by a unit, are grouped (26001 → 26,001; 1500 mm → 1,500 mm; a
 * year such as 2026 is left alone); and decimals with three or more fractional digits get
 * formatNumber's 4 significant digits (17.54527 → 17.55). Three is the shortest fraction that can
 * carry a fifth significant digit, and formatNumber leaves a number that already has four or
 * fewer unchanged, so the threshold never alters a tidy number. Never exponent form.
 */
export function tidyNumbers(text: string): string {
  return text
    .replace(/(?<![\w.])(\d+(?:\.\d+)?)e([+−-]?\d+)\b/g, (_m, mantissa: string, exp: string) =>
      formatNumber(Number(`${mantissa}e${exp.replace("−", "-")}`)),
    )
    .replace(new RegExp(String.raw`(?<![\d.,])\d{4}(?:\.\d+)?${UNIT_AFTER}`, "g"), (m) =>
      formatNumber(Number(m)),
    )
    .replace(/(?<![\d.,])\d{5,}(?![\d,]|\.\d)/g, (m) => formatCount(Number(m)))
    .replace(/(?<![\d.,])(\d+)\.(\d{3,})(?!\d)/g, (_m, int: string, frac: string) => {
      const v = Number(`${int}.${frac}`)
      // Below 1e-4 the digits are kept as written, to 8 decimals: "0.0000123456" → "0.00001234".
      return v < 1e-4 && v > 0 ? trimZeros(`${int}.${frac.slice(0, 8)}`) : formatNumber(v)
    })
}

/** The system's locale ("en-GB"), for choices that follow it, such as the report's paper size. */
export const systemLocale = (): string => new Intl.DateTimeFormat().resolvedOptions().locale

/*
 * Times. Every time a person reads prints through here, in their locale, time zone and 12- or
 * 24-hour clock, all taken from the system (`Intl.DateTimeFormat(undefined, …)`). `zone` exists so
 * tests can pin them; callers leave it out.
 */

/** The locale and time zone to print in; left out, the system's. */
export interface TimeZoneOptions {
  readonly locale?: string
  readonly timeZone?: string
}

const DAY_MS = 86_400_000

const formatter = (zone: TimeZoneOptions, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(zone.locale, {
    ...options,
    ...(zone.timeZone === undefined ? {} : { timeZone: zone.timeZone }),
  })

const readTime = (at: Date | string): Date | null => {
  const date = typeof at === "string" ? new Date(at) : at
  return Number.isNaN(date.getTime()) ? null : date
}

/** The calendar day `date` falls on in the zone, as a day count, so days can be subtracted. */
const dayNumber = (date: Date, zone: TimeZoneOptions): number => {
  const parts: Record<string, number> = Object.fromEntries(
    formatter(zone, { year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(date)
      .map((p) => [p.type, Number(p.value)]),
  )
  return Date.UTC(parts["year"] ?? 0, (parts["month"] ?? 1) - 1, parts["day"] ?? 1) / DAY_MS
}

const yearOf = (date: Date, zone: TimeZoneOptions): string =>
  formatter(zone, { year: "numeric" }).format(date)

const clock = (date: Date, zone: TimeZoneOptions): string =>
  formatter(zone, { timeStyle: "short" }).format(date)

/** "9:11 PM" or "21:11": the time of day alone. */
export const formatClockTime = (at: Date | string, zone: TimeZoneOptions = {}): string => {
  const date = readTime(at)
  return date === null ? String(at) : clock(date, zone)
}

/** "Dec 1, 2026 at 9:05 AM" or "1 Dec 2026 at 14:05": a time that stands alone, as in a report. */
export const formatDateTime = (at: Date | string, zone: TimeZoneOptions = {}): string => {
  const date = readTime(at)
  if (date === null) return String(at)
  const day = formatter(zone, { year: "numeric", month: "short", day: "numeric" }).format(date)
  return `${day} at ${clock(date, zone)}`
}

/** Whether two times fall on the same calendar day in the zone. */
export const isSameDay = (a: Date | string, b: Date | string, zone: TimeZoneOptions = {}) => {
  const [x, y] = [readTime(a), readTime(b)]
  return x !== null && y !== null && dayNumber(x, zone) === dayNumber(y, zone)
}

/**
 * A time as people say it, relative to `now`: "9:11 PM" today, "yesterday at 9:11 PM",
 * "Dec 1 at 9:11 PM" this year, and "Dec 1, 2025 at 9:11 PM" before. Unreadable input comes back
 * as given.
 */
export const formatTime = (
  at: Date | string,
  now: Date = new Date(),
  zone: TimeZoneOptions = {},
): string => {
  const date = readTime(at)
  if (date === null) return String(at)
  const daysAgo = dayNumber(now, zone) - dayNumber(date, zone)
  if (daysAgo === 0) return clock(date, zone)
  if (daysAgo === 1) return `yesterday at ${clock(date, zone)}`
  if (yearOf(date, zone) !== yearOf(now, zone)) return formatDateTime(date, zone)
  const day = formatter(zone, { month: "short", day: "numeric" }).format(date)
  return `${day} at ${clock(date, zone)}`
}

/**
 * How long ago something changed, as a list of files says it: "just now", "5 minutes ago",
 * "3 hours ago", "yesterday", "4 days ago", then the date ("on Dec 3", "on Dec 3, 2025"). Calendar
 * days in the zone decide "yesterday"; a time a little ahead of `now` is "just now".
 */
export const formatAgo = (
  at: Date | string,
  now: Date = new Date(),
  zone: TimeZoneOptions = {},
): string => {
  const date = readTime(at)
  if (date === null) return "at an unknown time"
  const ago = Math.max(0, now.getTime() - date.getTime())
  const minutes = Math.floor(ago / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`
  const days = dayNumber(now, zone) - dayNumber(date, zone)
  if (days <= 0) {
    const hours = Math.floor(minutes / 60)
    return hours === 1 ? "an hour ago" : `${hours} hours ago`
  }
  if (days === 1) return "yesterday"
  if (days < 7) return `${days} days ago`
  const sameYear = yearOf(date, zone) === yearOf(now, zone)
  const options: Intl.DateTimeFormatOptions = sameYear
    ? { month: "short", day: "numeric" }
    : { year: "numeric", month: "short", day: "numeric" }
  return `on ${formatter(zone, options).format(date)}`
}

/** A number in two digits: 7 → "07". */
const two = (n: number) => String(n).padStart(2, "0")

/** "2026-12-07T15:04:05" in local time, no zone: a machine stamp some files want (a Trash's info). */
export const localStamp = (date: Date): string => {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}
