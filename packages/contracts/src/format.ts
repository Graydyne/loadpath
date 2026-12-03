/*
 * The one place Loadpath turns a number into text: the app, the exported report, the server's
 * sentences, the solver's errors and the study's descriptions all print through here, so a value
 * reads the same wherever it appears. apps/web/test/format.test.ts bans toFixed, toPrecision and
 * Intl.NumberFormat everywhere else.
 *
 * Rules: a true minus sign (−), thousands grouped (26,001), trailing zeros trimmed, and plain
 * decimals from 1e-4 up to 1e6 with exponent form ("1.25e6", "3.12e−5") only outside that range.
 */

const MINUS = "−"

const group = (int: string): string => int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
const trimZeros = (digits: string): string =>
  digits.includes(".") ? digits.replace(/\.?0+$/, "") : digits
const signOf = (v: number, body: string): string => (v < 0 && body !== "0" ? MINUS : "")

/**
 * `sig` significant digits (4 unless asked), trailing zeros trimmed, thousands grouped, a true
 * minus: 26001 → "26,001", 0.0886 → "0.0886", −51.03 → "−51.03", 1250000 → "1.25e6". Not finite → "—".
 */
export function formatNumber(v: number, sig = 4): string {
  if (!Number.isFinite(v)) return "—"
  if (v === 0) return "0"
  const a = Math.abs(v)
  if (a >= 1e6 || a < 1e-4) {
    const [mantissa = "", exponent = ""] = a.toExponential(Math.max(0, sig - 1)).split("e")
    return `${v < 0 ? MINUS : ""}${trimZeros(mantissa)}e${exponent.replace("+", "").replace("-", MINUS)}`
  }
  const decimals = Math.max(0, sig - 1 - Math.floor(Math.log10(a)))
  const [int = "", frac] = a.toFixed(decimals).split(".")
  const tail = frac === undefined ? "" : frac.replace(/0+$/, "")
  const body = `${group(int)}${tail ? `.${tail}` : ""}`
  return `${signOf(v, body)}${body}`
}

/** A whole count with thousands grouped: 26001 → "26,001". */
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
 * A coordinate, length or vector component: rounded to 0.001 first, since below that it is
 * floating-point noise (a face at Z = 1e-13 is at Z = 0), then 4 significant digits.
 */
export const formatCoordinate = (c: number): string => formatNumber(Number(c.toFixed(3)) + 0)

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
  const decimals =
    largest === 0 ? 0 : Math.min(9, Math.max(0, 3 - Math.floor(Math.log10(largest))))
  return (v) => {
    if (!Number.isFinite(v)) return "—"
    const [int = "", frac] = Math.abs(v).toFixed(decimals).split(".")
    const body = `${group(int)}${frac === undefined ? "" : `.${frac}`}`
    return `${v < 0 && Number(body.replace(/,/g, "")) !== 0 ? MINUS : ""}${body}`
  }
}

/**
 * Tidy the numbers inside a sentence someone else wrote (the server, the solver, an agent):
 * integers of five or more digits are grouped (26001 → 26,001; a year such as 2026 is left alone)
 * and decimals with three or more fractional digits get formatNumber's 4 significant digits
 * (17.54527 → 17.55). Three is the shortest fraction that can carry a fifth significant digit,
 * and formatNumber leaves a number that already has four or fewer unchanged, so the threshold
 * never alters a tidy number. Never exponent form: 0.0000123456 → 0.00001234.
 */
export function tidyNumbers(text: string): string {
  return text
    .replace(/(?<![\d.,])\d{5,}(?![\d,]|\.\d)/g, (m) => formatCount(Number(m)))
    .replace(/(?<![\d.])(\d+)\.(\d{3,})(?!\d)/g, (_m, int: string, frac: string) => {
      const v = Number(`${int}.${frac}`)
      return v < 1e-4 && v > 0 ? `${int}.${frac.slice(0, 8).replace(/0+$/, "")}` : formatNumber(v)
    })
}
