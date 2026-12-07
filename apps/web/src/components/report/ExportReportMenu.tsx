import { Fragment, useState } from "react"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import {
  type ExportFormat,
  type ExportState,
  FORMAT_CHOICES,
  RESULT_CHOICES,
  exportLine,
  exportReport,
} from "../../lib/report-export"
import { exec, useSession } from "../../state/session-store"

/*
 * "Export ▾": the report as PDF, Word or HTML (report.export), then the results to share as a 3D
 * viewer, VTU or GIF (results.export), written into the study folder. One line beside it says
 * what happened, in words; colour only for a failure.
 */

export interface ExportReportMenuViewProps {
  readonly state: ExportState
  readonly canExport: boolean
  readonly onExport: (format: ExportFormat) => void
  /** The gallery's "choosing a format" state renders the menu open. */
  readonly defaultOpen?: boolean
}

export function ExportReportMenuView({
  state,
  canExport,
  onExport,
  defaultOpen = false,
}: ExportReportMenuViewProps) {
  const line = exportLine(state)
  const busy = state.phase === "exporting"
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {line === null ? null : (
        <span
          role={state.phase === "failed" ? "alert" : "status"}
          title={line}
          className={`flex min-w-0 items-center gap-1.5 text-sm ${state.phase === "failed" ? "text-fail" : ""}`}
        >
          {state.phase === "done" ? <Icon name="check" size="sm" className="text-dim" /> : null}
          {state.phase === "failed" ? <Icon name="circle-alert" size="sm" /> : null}
          <span className="truncate">{line}</span>
        </span>
      )}
      <DropdownMenu defaultOpen={defaultOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              size="sm"
              variant="ghost"
              disabled={!canExport || busy}
              focusableWhenDisabled
              title={canExport ? undefined : "Run the study first; exports need fresh results."}
            >
              {busy ? (
                <Spinner label="Exporting" />
              ) : (
                <Icon name="file-down" size="sm" data-icon="inline-start" />
              )}
              Export
              <Icon name="chevron-down" size="sm" data-icon="inline-end" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="min-w-56">
          {[FORMAT_CHOICES, RESULT_CHOICES].map((choices, i) => (
            <Fragment key={choices[0]?.format}>
              {i > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuGroup>
                {choices.map((c) => (
                  <DropdownMenuItem
                    key={c.format}
                    onClick={() => onExport(c.format)}
                    className="whitespace-nowrap"
                  >
                    <Icon name={c.icon} size="md" />
                    {c.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** The menu on the live session: exports need fresh results. */
export function ExportReportMenu() {
  const results = useSession((s) => s.snapshot?.results ?? null)
  const [state, setState] = useState<ExportState>({ phase: "idle" })
  const run = async (format: ExportFormat) => {
    setState({ phase: "exporting", format })
    // Failures show beside the menu, so no toast as well.
    setState(await exportReport((c) => exec(c, { quiet: true }), format))
  }
  return (
    <ExportReportMenuView
      state={state}
      canExport={results !== null && !results.stale}
      onExport={(f) => void run(f)}
    />
  )
}
