import { Spinner } from "@/components/ui/spinner"

/** A grey bar standing in for one line of text, at the line's own height. */
const Line = ({ className }: { className: string }) => (
  <span aria-hidden className={`block rounded-sm bg-hover ${className}`} />
)

/**
 * What /report shows while its code loads (layout audit S6: 11 s with nothing on Slow 4G). It is
 * the report's own frame at the report's own sizes: the 44px toolbar, the 760px column, the header
 * row, the verdict lines, the 380px plot and the five check rows, so the page lands without a
 * shift. It says it is opening, never that the report is ready. Kept in the workspace bundle and
 * free of the report's imports.
 */
export function ReportPending() {
  return (
    <div aria-busy className="min-h-dvh bg-background text-foreground">
      <div className="flex h-11 items-center gap-2 border-b border-line px-3 text-sm">
        <Spinner label="Opening the report" />
        <span className="spinner-delay">Opening the report</span>
      </div>
      <div className="mx-auto grid max-w-[760px] gap-10 px-6 py-10">
        <div className="flex items-end justify-between gap-6 border-b border-line-strong pb-3">
          <div className="grid gap-2">
            <Line className="h-5 w-56" />
            <Line className="h-4 w-72" />
          </div>
          <Line className="h-4 w-48" />
        </div>
        <div className="grid gap-2.5">
          <Line className="h-5 w-[min(100%,520px)]" />
          <Line className="h-4 w-[min(100%,420px)]" />
        </div>
        <span aria-hidden className="viewport-bg block h-[380px] rounded-xl" />
        <div className="grid gap-3">
          <Line className="h-4 w-32" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Line key={i} className="h-4 w-[min(100%,560px)]" />
          ))}
        </div>
      </div>
    </div>
  )
}
