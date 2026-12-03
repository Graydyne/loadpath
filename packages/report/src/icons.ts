import { raw } from "./html"

/** Agent glyph (four-point spark), same meaning as the UI's agent marker. */
export const AGENT_ICON = raw(
  '<svg width="12" height="12" viewBox="0 0 16 16" role="img" aria-label="Agent"><path d="M8 .8l1.7 5.5L15.2 8l-5.5 1.7L8 15.2l-1.7-5.5L.8 8l5.5-1.7z" fill="currentColor"/></svg>',
)

/** Person glyph. */
export const HUMAN_ICON = raw(
  '<svg width="12" height="12" viewBox="0 0 16 16" role="img" aria-label="Person"><circle cx="8" cy="5" r="3" fill="currentColor"/><path d="M2.2 15c.4-3.4 2.8-5.3 5.8-5.3s5.4 1.9 5.8 5.3z" fill="currentColor"/></svg>',
)

export const STATUS_MARK = { pass: "✓", warn: "!", fail: "✕" } as const
