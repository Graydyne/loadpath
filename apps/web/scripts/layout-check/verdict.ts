// Pass/fail for one measured action, and the tables run.ts prints. Pure: no browser, no files,
// so test/layout-check-verdict.test.ts can plant numbers and check the decision.

export const LIMITS = {
  /** An action's own control may move at most this far (any edge, settled samples). */
  ownMovePx: 4,
  /** Sum of every layout-shift entry inside the action's window, recent input included. */
  cls: 0.05,
} as const

export interface OwnResult {
  /** Readable locator, e.g. `button "OK"`. */
  readonly control: string
  /** Found at least once during the window. */
  readonly seen: boolean
  /** Largest distance any edge of its box travelled from where it was first seen, in px. */
  readonly movePx: number
}

export interface ActionResult {
  readonly action: string
  readonly cls: number
  readonly own: readonly OwnResult[]
  /** A step that could not run or an expectation that did not hold, e.g. `missing: button "OK"`. */
  readonly problems: readonly string[]
}

export type Failure =
  | {
      readonly action: string
      readonly kind: "moved"
      readonly control: string
      readonly px: number
    }
  | { readonly action: string; readonly kind: "cls"; readonly cls: number }
  | { readonly action: string; readonly kind: "missing"; readonly control: string }
  | { readonly action: string; readonly kind: "step"; readonly detail: string }

export const judge = (r: ActionResult): Failure[] => {
  const out: Failure[] = r.problems.map((detail) => ({ action: r.action, kind: "step", detail }))
  for (const o of r.own) {
    // A step that failed already explains why a control never showed up; one line is enough.
    if (!o.seen) {
      if (r.problems.length === 0)
        out.push({ action: r.action, kind: "missing", control: o.control })
    } else if (o.movePx > LIMITS.ownMovePx)
      out.push({ action: r.action, kind: "moved", control: o.control, px: o.movePx })
  }
  if (r.cls > LIMITS.cls) out.push({ action: r.action, kind: "cls", cls: r.cls })
  return out
}

const row = (cells: readonly string[], widths: readonly number[]): string =>
  cells
    .map((c, i) => c.padEnd(widths[i] ?? 0))
    .join("  ")
    .trimEnd()

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string => {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
  const rule = widths.map((w) => "-".repeat(w))
  return [row(head, widths), row(rule, widths), ...rows.map((r) => row(r, widths))].join("\n")
}

const describeFailure = (f: Failure): [string, string, string] => {
  switch (f.kind) {
    case "moved":
      return [`${f.control} moved`, `${f.px.toFixed(1)} px`, `${LIMITS.ownMovePx} px`]
    case "cls":
      return ["CLS", f.cls.toFixed(4), String(LIMITS.cls)]
    case "missing":
      return [`missing: ${f.control}`, "never found", "present"]
    case "step":
      return [f.detail, "", ""]
  }
}

/** One line per failure: action, check, measured, limit. */
export const failureTable = (failures: readonly Failure[]): string =>
  table(
    ["action", "check", "measured", "limit"],
    failures.map((f) => [f.action, ...describeFailure(f)]),
  )

/** Every action: verdict, CLS and its worst own-control move. */
export const resultTable = (results: readonly ActionResult[]): string =>
  table(
    ["", "action", "CLS", "own control moved most", "px"],
    results.map((r) => {
      const worst = r.own.reduce<OwnResult | null>(
        (w, o) => (o.seen && (w === null || o.movePx > w.movePx) ? o : w),
        null,
      )
      return [
        judge(r).length > 0 ? "FAIL" : "ok",
        r.action,
        r.cls.toFixed(4),
        worst?.control ?? "-",
        worst ? worst.movePx.toFixed(1) : "-",
      ]
    }),
  )
