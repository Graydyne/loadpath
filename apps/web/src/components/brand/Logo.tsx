import { cn } from "@/lib/utils"
import { AGENT_PATH, ENGINEER_PATH, MARK_VIEWBOX } from "@loadpath/brand"

type Common = {
  /** `color` paints the agent bracket with `--agent`; `mono` draws both in the current ink. */
  tone?: "color" | "mono"
  /** Mark size in px; the title bar uses 16. */
  size?: number
  className?: string
}

/**
 * `mark` is the symbol alone. `decorative` is required so every caller decides: true when a
 * visible "Loadpath" sits beside it (hidden from screen readers, so the name is read once),
 * false when the mark is the only thing naming the app (an image labelled "Loadpath").
 * `wordmark` sets the name as live text beside the symbol, so its symbol is always hidden.
 */
type LogoProps = Common & ({ variant: "mark"; decorative: boolean } | { variant: "wordmark" })

/** The Loadpath brand mark: the engineer's bracket and the agent's, clasping one opening. */
export function Logo(props: LogoProps) {
  const { variant, tone = "color", size = 16, className } = props
  const named = props.variant === "mark" && !props.decorative
  const mark = (
    <svg
      width={size}
      height={size}
      viewBox={MARK_VIEWBOX}
      className="shrink-0"
      {...(named ? { role: "img", "aria-label": "Loadpath" } : { "aria-hidden": true })}
    >
      <path d={ENGINEER_PATH} fill="currentColor" />
      <path d={AGENT_PATH} fill={tone === "color" ? "var(--agent)" : "currentColor"} />
    </svg>
  )
  if (variant === "mark") return <span className={cn("inline-flex", className)}>{mark}</span>
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold", className)}>
      {mark}
      Loadpath
    </span>
  )
}
