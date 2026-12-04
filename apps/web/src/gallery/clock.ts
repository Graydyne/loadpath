/**
 * The gallery's clock: 3 Dec 2026, 12:00 UTC, standing still. Every "now" in an entry (history
 * times, "an hour ago", the activity pill's news window) reads it, so a screenshot does not
 * depend on when it was taken and items stamped in one seed never race each other's order.
 * Timers and animation frames still run; only the date stands still.
 */
export const GALLERY_NOW = Date.UTC(2026, 11, 3, 12, 0)

export function freezeClock() {
  const RealDate = Date
  class FrozenDate extends RealDate {
    constructor(...args: readonly unknown[]) {
      if (args.length === 0) super(GALLERY_NOW)
      else super(...(args as [string | number | Date]))
    }
    static override now() {
      return GALLERY_NOW
    }
  }
  globalThis.Date = FrozenDate as DateConstructor
}
