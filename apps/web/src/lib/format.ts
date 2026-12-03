/*
 * Numbers print through @loadpath/contracts (format.ts), the one formatter the report, server and
 * solver also use; import it from there. The re-export below serves files other work is
 * reshaping right now (viewport, tree, inspector) and goes once they import contracts directly.
 * This module keeps what is web-only: clock times and durations.
 */

export { formatCount, formatGrowth, formatNumber, plural } from "@loadpath/contracts"

/** "12:05". Clock times in the activity feed and the verdict. */
const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" })
export const formatClock = (iso: string): string => CLOCK.format(new Date(iso))

/** "3 Dec 2026, 12:05". */
const STAMP = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})
export const formatStamp = (iso: string): string => STAMP.format(new Date(iso))

/** A run's wall time: "41 s", "2 min 39 s", "1 h 5 min". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`
  const h = Math.floor(m / 60)
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`
}
