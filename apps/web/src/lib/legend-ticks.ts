/** Labels closer than this (a caption line plus air) read as one smear. */
export const TICK_GAP_PX = 18

/**
 * The legend's evenly spaced ticks that fit a bar `barPx` tall: every k-th, with k dividing the
 * interval count so the min and max always stay, and k the smallest that keeps labels apart.
 */
export function ticksThatFit<T>(ticks: readonly T[], barPx: number): readonly T[] {
  const intervals = ticks.length - 1
  if (intervals < 1) return ticks
  for (let k = 1; k <= intervals; k++) {
    if (intervals % k !== 0) continue
    if ((barPx * k) / intervals >= TICK_GAP_PX) return ticks.filter((_, i) => i % k === 0)
  }
  return [ticks[0] as T, ticks[intervals] as T]
}
