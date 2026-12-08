/*
 * Bringing a tree row into view (Penpot's layer reveal): nothing when it is already whole on
 * screen, a smooth scroll when it is near, an instant jump when it is more than a screen away, and
 * always to the middle of the list.
 */

export interface Span {
  readonly top: number
  readonly bottom: number
}

/** How to scroll `row` into `view` (client px), or null when it is already whole in view. */
export function revealBehavior(view: Span, row: Span): ScrollBehavior | null {
  if (row.top >= view.top && row.bottom <= view.bottom) return null
  const away = row.top < view.top ? view.top - row.top : row.bottom - view.bottom
  return away > view.bottom - view.top ? "instant" : "smooth"
}

/** The scroll position that puts `row` in the middle of `view`, from its current `scrollTop`. */
export const centredScrollTop = (view: Span, row: Span, scrollTop: number): number =>
  scrollTop + (row.top - view.top) - (view.bottom - view.top - (row.bottom - row.top)) / 2
