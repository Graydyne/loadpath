import { CircleAlert, Square, TriangleAlert } from "lucide-react"
import { useState } from "react"
import { plural } from "@loadpath/contracts"
import { timeLeft } from "../../lib/run-progress"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia } from "@/components/ui/item"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { problemFix, problemText } from "@/lib/problems"
import { cn } from "@/lib/utils"
import type { JobKind, Problem, RunSnapshot, RunStage, StudySnapshot } from "@loadpath/contracts"
import type { ExecError } from "@/protocol/rpc"
import { clearRunError, exec, useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { RunIcon } from "../icons"

export const STAGES: readonly { id: RunStage; label: string; weight: number }[] = [
  { id: "meshing", label: "Meshing", weight: 0.3 },
  { id: "solving", label: "Solving", weight: 0.38 },
  { id: "checking-singularities", label: "Singularities", weight: 0.24 },
  { id: "post", label: "Finishing", weight: 0.08 },
]

const JOB_LABEL = {
  import: "Importing part",
  open: "Opening study",
  run: "Starting run",
  sweep: "Running sweep",
  report: "Writing report",
} as const

export function overallPct(stage: RunStage, pct: number): number {
  let acc = 0
  for (const s of STAGES) {
    if (s.id === stage) return Math.round((acc + (s.weight * pct) / 100) * 100)
    acc += s.weight
  }
  return 100
}

/** Each problem is one line: what is wrong, then the fix. Only an error takes colour. */
function ProblemList({ problems, onFix }: { problems: readonly Problem[]; onFix: () => void }) {
  // Labels name the items ("Roller/Slider-1"); without a session the text says "the fixtures".
  const items = useSession((s) => s.snapshot?.items) ?? []
  if (problems.length === 0)
    return <p className="px-2 py-2 text-dim">No problems. The study is ready to run.</p>
  return (
    <ItemGroup className="gap-1">
      {problems.map((p) => {
        const fix = problemFix(p)
        const err = p.severity === "error"
        return (
          <Item key={`${p.code}-${p.items?.join() ?? ""}`} size="xs" className="items-start">
            <ItemMedia className={err ? "text-fail" : "text-foreground"}>
              {err ? (
                <CircleAlert className="size-4" aria-label="Error" />
              ) : (
                <TriangleAlert className="size-4" aria-label="Warning" />
              )}
            </ItemMedia>
            <ItemContent>
              <p className="text-xs">{problemText(p, { items })}</p>
            </ItemContent>
            {fix ? (
              <ItemActions>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    fix.run()
                    onFix()
                  }}
                >
                  {fix.label}
                </Button>
              </ItemActions>
            ) : null}
          </Item>
        )
      })}
    </ItemGroup>
  )
}

/**
 * At least 216px, so swapping readiness, progress and Run does not shift the centred bar; it
 * grows rather than cut a word.
 */
const SLOT = "flex min-w-[216px] shrink-0 items-center justify-end gap-1"

/** A job in progress as the Run area shows it: the running word, percent and time left. */
export interface RunActivity {
  readonly kind: JobKind
  readonly label: string
  /** Overall percent, 0..100. */
  readonly total: number
  /** "1 min 20 s left", or null until the estimate means something. */
  readonly left: string | null
  /** True for a job with no stages that has not reported progress: a spinner, not a bar. */
  readonly waiting: boolean
}

/** What the session says is running, or null when nothing is. */
export function runActivity(
  run: RunSnapshot,
  progress: { readonly stage: string; readonly pct: number } | null,
  startedAt: number | null,
  progressAt: number | null,
): RunActivity | null {
  if (run.state !== "busy" && !progress) return null
  const stage =
    (progress?.stage as RunStage | undefined) ?? (run.state === "busy" ? run.stage : null)
  const pct = progress?.pct ?? (run.state === "busy" ? run.pct : 0)
  const kind = run.state === "busy" ? run.kind : "run"
  // Imports, opens, sweeps and reports have no stages; they show their kind.
  const total = stage === null ? Math.round(pct) : overallPct(stage, pct)
  return {
    kind,
    label: stage !== null ? (STAGES.find((s) => s.id === stage)?.label ?? stage) : JOB_LABEL[kind],
    total,
    left: stage === null ? null : timeLeft(startedAt, progressAt ?? 0, total),
    waiting: stage === null && total === 0,
  }
}

/** Run button with readiness state and inline progress (never a modal), wired to the session. */
export function RunControl() {
  const snap = useSession((s) => s.snapshot)
  const progress = useSession((s) => s.progress)
  const open = useUi((s) => s.problemsOpen)
  const setUi = useUi((s) => s.set)
  const runError = useSession((s) => s.runError)
  const startedAt = useSession((s) => s.runStartedAt)
  const progressAt = useSession((s) => s.progressAt)
  if (snap?.geometry.status !== "loaded") return null
  return (
    <RunControlView
      problems={snap.problems}
      results={snap.results}
      activity={runActivity(snap.run, progress, startedAt, progressAt)}
      runError={runError}
      problemsOpen={open}
      onProblemsOpenChange={(o) => setUi({ problemsOpen: o })}
    />
  )
}

export function RunControlView({
  problems,
  results,
  activity,
  runError,
  problemsOpen,
  onProblemsOpenChange,
  cancelOpen = false,
}: {
  problems: StudySnapshot["problems"]
  results: StudySnapshot["results"]
  activity: RunActivity | null
  runError: ExecError | null
  problemsOpen: boolean
  onProblemsOpenChange: (open: boolean) => void
  /** Whether the cancel question starts open (the gallery shows it). */
  cancelOpen?: boolean
}) {
  if (activity) {
    const { kind, label, total, left, waiting } = activity
    return (
      <div className={SLOT}>
        {/* Inline progress, never a modal: the running word, time left, percent, a 6px track. */}
        <div role="status" className="grid h-8 flex-1 content-center gap-1 rounded-full px-3">
          <div className="flex items-baseline gap-2 text-xs">
            {waiting ? <Spinner className="self-center text-dim" label={label} /> : null}
            {/* The stage word is the news: it never truncates (design rule "never-truncated"). */}
            <span data-never-truncate className="shimmer shrink-0 font-medium whitespace-nowrap">
              {label}
            </span>
            {/* Time left gives way first; the percent stays whole. */}
            <span className="tnum ml-auto min-w-0 truncate text-dim">
              {left ? `${left} ·` : ""}
            </span>
            <span className="tnum -ml-1 shrink-0 text-dim">{total}%</span>
          </div>
          <Progress
            value={total}
            className="**:data-[slot=progress-track]:h-1.5 **:data-[slot=progress-track]:bg-press"
            aria-label={`${label}, ${total}%`}
          />
        </div>
        {kind === "run" || kind === "sweep" ? (
          <CancelRun kind={kind} defaultOpen={cancelOpen} />
        ) : null}
      </div>
    )
  }

  const errors = problems.filter((p) => p.severity === "error")
  const warnings = problems.filter((p) => p.severity === "warning")
  const stale = results?.stale ?? false
  const fresh = results !== null && !stale
  const state = errors.length > 0 ? "error" : stale || warnings.length > 0 ? "warn" : "ok"

  return (
    <div className={SLOT}>
      <Popover open={problemsOpen} onOpenChange={onProblemsOpenChange}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              className={cn(
                "h-8 min-w-0 rounded-full px-2.5",
                // Only a blocking problem takes colour (DESIGN.md: one accent, only for fail).
                state === "error" && "text-fail hover:text-fail",
                state === "warn" && "text-foreground",
                state === "ok" && "text-dim",
              )}
            />
          }
        >
          {errors.length > 0 ? (
            <>
              <CircleAlert data-icon="inline-start" />
              <span className="truncate">
                {plural(errors.length, { one: "problem", other: "problems" })}
              </span>
            </>
          ) : warnings.length > 0 ? (
            <>
              <TriangleAlert data-icon="inline-start" />
              <span className="truncate">
                {stale
                  ? "Out of date"
                  : plural(warnings.length, { one: "warning", other: "warnings" })}
              </span>
            </>
          ) : (
            <span className="truncate">
              {stale ? "Out of date" : fresh ? "Up to date" : "Ready"}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent align="center" sideOffset={10} className="w-[360px] gap-1 p-1.5">
          <PopoverHeader className="px-2 pt-1">
            <PopoverTitle>
              {errors.length > 0
                ? `Fix ${errors.length === 1 ? "this" : "these"} before running`
                : "Setup check"}
            </PopoverTitle>
          </PopoverHeader>
          <ProblemList problems={problems} onFix={() => onProblemsOpenChange(false)} />
        </PopoverContent>
      </Popover>
      {runError !== null ? (
        <Popover open onOpenChange={(o) => !o && clearRunError()}>
          <PopoverTrigger
            render={<Button variant="ghost" size="icon" className="rounded-full text-fail" />}
            aria-label={runError.retry === "safe" ? "Run refused, try again" : "Run refused"}
          >
            <CircleAlert />
          </PopoverTrigger>
          <PopoverContent align="center" sideOffset={10} className="w-[320px] gap-1">
            <PopoverHeader>
              <PopoverTitle>{runError.message}</PopoverTitle>
            </PopoverHeader>
            <p className="text-xs text-dim">{runError.fix}</p>
          </PopoverContent>
        </Popover>
      ) : null}
      <Tip label="Run study" shortcut="mod+r">
        <Button
          className="h-8 shrink-0 rounded-full px-3"
          disabled={errors.length > 0}
          focusableWhenDisabled
          onClick={() => void exec({ cmd: "study.run" })}
        >
          <RunIcon data-icon="inline-start" /> Run study
        </Button>
      </Tip>
    </div>
  )
}

/**
 * Stop the running solve. A run can take minutes and stopping loses that work, so it asks once;
 * the answer says what survives (the study and the last results).
 */
function CancelRun({ kind, defaultOpen }: { kind: "run" | "sweep"; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={kind === "run" ? "Cancel run" : "Cancel sweep"}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 rounded-full text-dim"
              aria-label={kind === "run" ? "Cancel run" : "Cancel sweep"}
            />
          }
        >
          <Square className="size-3 fill-current" />
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className="w-64 gap-3">
        <PopoverHeader>
          <PopoverTitle>Cancel the {kind}?</PopoverTitle>
        </PopoverHeader>
        <p className="text-xs">
          The work so far is lost. The study and the last results stay as they are.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Keep running
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              setOpen(false)
              void exec({ cmd: "study.cancel" })
            }}
          >
            Cancel {kind}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
