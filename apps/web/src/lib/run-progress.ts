const pad = (n: number) => String(n).padStart(2, "0")

/** "48 s", "1:12", "1:30:00": short enough to sit beside the stage word without crowding it. */
function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

/**
 * "1:20 left", from the elapsed time and the overall percent. Null until the estimate means
 * something (5% done and 3 s in), so the row never shows a wild first guess.
 */
export function timeLeft(startedAt: number | null, now: number, pct: number): string | null {
  if (startedAt === null || pct < 5 || pct >= 100) return null
  const elapsed = now - startedAt
  if (elapsed < 3000) return null
  const left = (elapsed * (100 - pct)) / pct
  // Under a second to go, the percent already says it.
  return left < 1000 ? null : `${clock(left)} left`
}
