import { useState } from "react"
import { incrementWords, personWords, plural } from "@loadpath/contracts"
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
import { RunStages } from "@/components/ui/run-stages"
import { RunSteps } from "@/components/verdict/Steps"
import { runSteps, type RunStep } from "@/lib/tool-rows"
import { Shimmer } from "@/components/ui/shimmer"
import { Spinner } from "@/components/ui/spinner"
import { capitalise } from "@/lib/format"
import { partSizeReadings, problemFix, problemText } from "@/lib/problems"
import { motionPreviewProps } from "@/lib/motion-preview"
import { runFix } from "./command-context"
import { cn } from "@/lib/utils"
import type { JobKind, Problem, RunSnapshot, RunStage, StudySnapshot } from "@loadpath/contracts"
import type { ExecError } from "@/protocol/rpc"
import { currentJob, runProgress, type Run } from "@/state/run"
import { dismissRunError, exec, useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { editorOf } from "@/state/editor"
import { COMPACT_BAR, rightPanel } from "@/lib/panels"
import { useCompact } from "@/lib/compact"
import { Icon } from "../icon"
import { MeshFailure } from "./MeshFailure"
import { studyJob } from "@/lib/study-jobs"

export const STAGES: readonly { id: RunStage; label: string }[] = [
  { id: "meshing", label: "Meshing" },
  { id: "solving", label: "Solving" },
  { id: "checking-singularities", label: "Singularities" },
  { id: "post", label: "Finishing" },
]

const JOB_LABEL = {
  import: "Importing part",
  open: "Opening study",
  run: "Starting run",
  sweep: "Running sweep",
  report: "Writing report",
  mesh: "Meshing part",
  converge: "Mesh study",
} as const

const NO_GEOMETRY: StudySnapshot["geometry"] = { status: "none" }

/**
 * A mesh study's step in words: its two extra meshes are made, then solved, each a quarter of
 * the job (session-core convergeStudy), so the percentage says which mesh it is on.
 */
const convergeWords = (stage: RunStage, percent: number) => {
  const mesh = `mesh ${(Math.min(3, Math.floor(percent / 25)) % 2) + 1} of 2`
  const verb = stage === "solving" ? "solving" : "making"
  return { label: capitalise(mesh), says: `Mesh study: ${verb} ${mesh}` }
}

/**
 * Each problem is one row and the row is the button: what is wrong, said once. Only an error takes
 * colour. Rows without a fix are plain text.
 */
function ProblemList({ problems, onFix }: { problems: readonly Problem[]; onFix: () => void }) {
  // Labels name the items ("Roller/Slider-1"); without a session the text says "the fixtures".
  const items = useSession((s) => s.snapshot?.items) ?? []
  const geometry = useSession((s) => s.snapshot?.geometry) ?? NO_GEOMETRY
  if (problems.length === 0)
    return <p className="px-2 py-2">No problems. The study is ready to run.</p>
  return (
    <ItemGroup className="gap-0.5">
      {problems.map((p) => {
        const fix = problemFix(p, { items })
        // A part whose size several unit readings would fix: a button for each.
        const readings = partSizeReadings(p, { geometry })
        const err = p.severity === "error"
        const body = (
          <>
            <ItemMedia className={err ? "text-fail" : "text-foreground"}>
              <Icon
                name={err ? "circle-alert" : "triangle-alert"}
                size="md"
                label={err ? "Error" : "Warning"}
              />
            </ItemMedia>
            <ItemContent>
              <p className="text-xs">{problemText(p, { items })}</p>
            </ItemContent>
          </>
        )
        const key = `${p.code}-${p.items?.join() ?? ""}`
        const preview = motionPreviewProps(p)
        return fix ? (
          <Item
            key={key}
            size="xs"
            {...preview}
            render={
              <Button
                variant="ghost"
                aria-label={`${problemText(p, { items })} ${fix.label}`}
                onClick={() => {
                  runFix(fix)
                  onFix()
                }}
              />
            }
            className="h-auto w-full justify-start text-left font-normal whitespace-normal"
          >
            {body}
            <ItemActions>
              <Icon name="chevron-right" size="sm" className="text-dim" />
            </ItemActions>
          </Item>
        ) : (
          <Item key={key} size="xs" {...preview}>
            {body}
            {readings.length > 0 ? (
              <ItemActions className="flex-col items-end gap-0.5">
                {readings.map((r) => (
                  <Button
                    key={r.label}
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      runFix(r)
                      onFix()
                    }}
                  >
                    {r.label}
                  </Button>
                ))}
              </ItemActions>
            ) : null}
          </Item>
        )
      })}
    </ItemGroup>
  )
}

/**
 * One fixed width for every state (readiness, progress, a refusal), so swapping them never
 * re-centres the bar or shifts its other verbs.
 */
const SLOT = cn(
  "relative flex w-[236px] shrink-0 items-center justify-end gap-1",
  COMPACT_BAR.runSlot,
)
const slot = { "data-stable-slot": "run-control" } as const

/** A job in progress as the Run area shows it: the running word, percent and time left. */
export interface RunActivity {
  readonly kind: JobKind
  /** The run's stage, drawn beside its word; null for jobs without stages. */
  readonly stage: RunStage | null
  /** The news in a word or two: it is never cut off, so it must fit the compact bar. */
  readonly label: string
  /** The whole of it, for the opened stages and a screen reader. */
  readonly says: string
  /** Overall percent, 0..100. */
  readonly total: number
  /**
   * Beside the label where there is room, giving way first: where a contact solve is in its load, or
   * "1:20 left" (null until the estimate means something).
   */
  readonly detail: string | null
  /** True for a job with no stages that has not reported progress: a spinner, not a bar. */
  readonly waiting: boolean
  /** The run's stages as steps, for the progress's popover; null for jobs without stages. */
  readonly steps: readonly RunStep[] | null
}

/**
 * What is running, or null when nothing is: `currentJob` (the one reading of the run), with the
 * time left this client's run has seen.
 */
export function runActivity(snapshotJob: RunSnapshot, run: Run): RunActivity | null {
  const job = currentJob(snapshotJob, run)
  if (job === null) return null
  const progress = runProgress(run)
  const { kind, stage, percent: total } = job
  // Imports, opens, sweeps and reports have no stages; they show their kind.
  // The estimate is as of the latest progress event, not of render.
  const startedAt = run.state === "running" && progress !== null ? run.startedAt : null
  const increment =
    progress?.progress.increment ??
    (snapshotJob.state === "busy" ? snapshotJob.progress?.increment : undefined)
  const stageLabel = stage === null ? null : (STAGES.find((s) => s.id === stage)?.label ?? stage)
  const inLoad = increment === undefined ? null : incrementWords(increment)
  const word = stageLabel ?? JOB_LABEL[kind]
  const words =
    stage !== null && kind === "converge"
      ? convergeWords(stage, total)
      : { label: word, says: inLoad === null ? word : `${word} · ${inLoad}` }
  return {
    kind,
    stage,
    ...words,
    total,
    detail: inLoad ?? (stage === null ? null : timeLeft(startedAt, progress?.at ?? 0, total)),
    waiting: stage === null && total === 0,
    steps:
      stage === null
        ? null
        : runSteps(
            progress?.progress ?? (snapshotJob.state === "busy" ? snapshotJob.progress : null),
          ),
  }
}

/** Run button with readiness state and inline progress (never a modal), wired to the session. */
export function RunControl() {
  const snap = useSession((s) => s.snapshot)
  const run = useSession((s) => s.run)
  const editorOpen = useUi((s) => editorOf(s.mode) !== null)
  const open = useUi((s) => s.problemsOpen)
  const setOpen = useUi((s) => s.setOpen)
  const flashGuide = useUi((s) => s.flashGuide)
  const dismissedProposal = useUi((s) => s.dismissedProposal)
  if (snap?.geometry.status !== "loaded") return null
  return (
    <RunControlView
      problems={snap.problems}
      results={snap.results}
      activity={runActivity(snap.run, run)}
      runError={run.state === "failed" ? run.error : null}
      problemsOpen={open}
      onProblemsOpenChange={(o) => setOpen("problems", o)}
      // The setup guide already lists the problems: point at it rather than repeat it.
      onShowProblems={
        rightPanel(snap, editorOpen, dismissedProposal) === "guide" ? flashGuide : null
      }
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
  onShowProblems = null,
  cancelOpen = false,
  stepsOpen = false,
}: {
  problems: StudySnapshot["problems"]
  results: StudySnapshot["results"]
  activity: RunActivity | null
  runError: ExecError | null
  problemsOpen: boolean
  onProblemsOpenChange: (open: boolean) => void
  /** Shows the problems somewhere already on screen instead of the popover; null opens it. */
  onShowProblems?: (() => void) | null
  /** Whether the cancel question starts open (the gallery shows it). */
  cancelOpen?: boolean
  /** Whether the run's stages start open (the gallery shows them). */
  stepsOpen?: boolean
}) {
  if (activity) {
    const { kind, stage, label, says, total, detail, waiting, steps } = activity
    const cancellable = studyJob(kind)
    // Inline progress, never a modal: "Solving · 1:20 left   41%" on one line, a 2px track under
    // it. The percent has its own fixed column at the end, so neither the stage word nor the digit
    // count moves it: "100%" is wider than four digits. A run's line opens its stages as steps.
    const line = (
      <>
        {stage !== null ? (
          <RunStages stage={stage} className={COMPACT_BAR.hidden} />
        ) : waiting ? (
          <Spinner className="text-dim" label={label} />
        ) : null}
        {/* The stage word is the news: it never truncates (design rule "never-truncated"). */}
        <Shimmer data-never-truncate className="shrink-0 font-medium whitespace-nowrap">
          {label}
        </Shimmer>
        {/* The detail and the stage marks give way first: the compact bar has room for neither. */}
        {detail !== null ? (
          <span className={cn("tnum min-w-0 flex-1 truncate", COMPACT_BAR.hidden)}>· {detail}</span>
        ) : null}
        <span
          data-stable-part="percent"
          className="tnum ml-auto w-[5ch] shrink-0 text-right"
          aria-hidden={waiting}
        >
          {waiting ? "" : `${total}%`}
        </span>
      </>
    )
    return (
      <div {...slot} className={SLOT}>
        {steps !== null ? (
          <Popover defaultOpen={stepsOpen}>
            <Tip label="Run stages">
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    className={cn(
                      "h-8 min-w-0 flex-1 justify-start gap-1.5 rounded-full pr-0 pl-2.5 text-xs font-normal",
                      COMPACT_BAR.progress,
                    )}
                  />
                }
              >
                <span role="status" className="flex min-w-0 flex-1 items-center gap-1.5">
                  {line}
                </span>
              </PopoverTrigger>
            </Tip>
            <PopoverContent align="center" sideOffset={10} className="w-56 gap-2.5">
              <PopoverHeader>
                <PopoverTitle>{says === label ? "Run stages" : says}</PopoverTitle>
              </PopoverHeader>
              <RunSteps steps={steps} />
            </PopoverContent>
          </Popover>
        ) : (
          <div
            role="status"
            className={cn(
              "flex h-8 min-w-0 flex-1 items-center gap-1.5 pl-2.5 text-xs",
              COMPACT_BAR.progress,
            )}
          >
            {line}
          </div>
        )}
        {/* The cancel square's place is kept for jobs that cannot be cancelled. */}
        {cancellable !== null ? (
          <CancelRun kind={cancellable} defaultOpen={cancelOpen} />
        ) : (
          <span aria-hidden className="size-6 shrink-0" />
        )}
        {waiting ? null : (
          <Progress
            value={total}
            className="absolute inset-x-2.5 -bottom-1 **:data-[slot=progress-track]:h-0.5 **:data-[slot=progress-track]:bg-press"
            aria-label={`${says}, ${total}%`}
          />
        )}
      </div>
    )
  }

  const errors = problems.filter((p) => p.severity === "error")
  const warnings = problems.filter((p) => p.severity === "warning")
  const stale = results?.stale ?? false
  const fresh = results !== null && !stale
  const blocked = errors.length > 0
  const warned = warnings.length > 0 && !stale
  const readiness = blocked
    ? plural(errors.length, { one: "problem", other: "problems" })
    : warned
      ? plural(warnings.length, { one: "warning", other: "warnings" })
      : stale
        ? "Out of date"
        : fresh
          ? "Up to date"
          : "Ready"
  const openChange = (o: boolean) => {
    if (o && onShowProblems !== null) onShowProblems()
    else onProblemsOpenChange(o)
  }

  // Two fixed places: the readiness word fills the left and ends against Run study, which keeps one
  // width and position in every state (layout audit #1: it jumped 76px when setup completed).
  return (
    <div {...slot} className={SLOT}>
      {runError !== null ? (
        <RunRefusal
          // A new refusal opens afresh.
          key={runError.message}
          error={runError}
          saidByVerdict={personWords(results?.staleReason ?? "").includes(runError.message)}
        />
      ) : null}
      <Popover open={problemsOpen} onOpenChange={openChange}>
        <Tip label={blocked ? "Fix these before running" : "Setup check"}>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                // Named by its word even where the compact bar shows only the icon.
                aria-label={readiness}
                className={cn(
                  "h-8 min-w-0 rounded-full px-2.5",
                  // The compact bar keeps only the icon, for problems and warnings, and none beside
                  // a refused run's own icon.
                  (runError !== null || !(blocked || warned)) && COMPACT_BAR.hidden,
                  blocked
                    ? "text-fail"
                    : warnings.length > 0 || stale
                      ? "text-foreground"
                      : "text-dim",
                )}
              />
            }
          >
            {blocked || warned ? (
              <Icon
                name={blocked ? "circle-alert" : "triangle-alert"}
                size="md"
                data-icon="inline-start"
              />
            ) : null}
            <span className={cn("tnum truncate", COMPACT_BAR.hidden)}>{readiness}</span>
          </PopoverTrigger>
        </Tip>
        <PopoverContent align="center" sideOffset={10} className="w-[340px] gap-1 p-1.5">
          <PopoverHeader className="px-2 pt-1">
            <PopoverTitle>
              {blocked
                ? `Fix ${errors.length === 1 ? "this" : "these"} before running`
                : "Setup check"}
            </PopoverTitle>
          </PopoverHeader>
          <ProblemList problems={problems} onFix={() => onProblemsOpenChange(false)} />
        </PopoverContent>
      </Popover>
      {/* Blocked, Run is an outline that shows the problems (the filled Run only when it can run). */}
      <Tip label={blocked ? "Fix these before running" : "Run study"} shortcut="mod+r">
        <Button
          data-stable-part="run"
          variant={blocked ? "outline" : "default"}
          className="h-8 w-[108px] shrink-0 rounded-full px-3"
          aria-label={
            blocked
              ? `Run study, ${plural(errors.length, { one: "problem", other: "problems" })} to fix`
              : undefined
          }
          onClick={() => (blocked ? openChange(true) : void exec({ cmd: "study.run" }))}
        >
          <Icon name="run" size="md" data-icon="inline-start" /> Run study
        </Button>
      </Tip>
    </div>
  )
}

/**
 * Why the run was refused or failed, open from its icon until closed. In a compact window it would
 * open over the verdict, which already says why the last run failed: there it waits for a press.
 */
function RunRefusal({ error, saidByVerdict }: { error: ExecError; saidByVerdict: boolean }) {
  const waits = useCompact() && saidByVerdict
  const [asked, setAsked] = useState(false)
  const openChange = (open: boolean) => {
    if (waits) setAsked(open)
    else if (!open) dismissRunError()
  }
  return (
    <Popover open={!waits || asked} onOpenChange={openChange}>
      <PopoverTrigger
        render={<Button variant="ghost" size="icon" className="rounded-full text-fail" />}
        aria-label={error.retry === "safe" ? "Run refused, try again" : "Run refused"}
      >
        <Icon name="circle-alert" size="md" />
      </PopoverTrigger>
      <PopoverContent align="center" sideOffset={10} className="w-[320px] gap-1">
        <PopoverHeader>
          <PopoverTitle>{error.message}</PopoverTitle>
        </PopoverHeader>
        {error.fix === "" ? null : <p className="text-xs">{error.fix}</p>}
        <MeshFailure error={error} />
      </PopoverContent>
    </Popover>
  )
}

/**
 * Stop the running solve. A run can take minutes and stopping loses that work, so it asks once;
 * the answer says what survives (the study and the last results). The title bar's Stop beside a
 * working agent (`stopping`: whose run it is) asks the same question and sends the same cancel.
 */
export function CancelRun({
  kind,
  defaultOpen,
  stopping = null,
}: {
  /** The job's word: "run", "sweep" or "mesh study" (lib/study-jobs). */
  kind: string
  defaultOpen: boolean
  /** The agent whose run Stop cancels: a text button "Stop" instead of the square. */
  stopping?: string | null
}) {
  const [open, setOpen] = useState(defaultOpen)
  const label = `Cancel ${kind}`
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={stopping === null ? label : `Stop ${stopping}'s ${kind}`}>
        <PopoverTrigger
          render={
            stopping === null ? (
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 rounded-full text-dim"
                aria-label={label}
              />
            ) : (
              <Button variant="ghost" size="sm" className="shrink-0" />
            )
          }
        >
          <Icon name="square" size="xs" className="fill-current" data-icon="inline-start" />
          {stopping === null ? null : "Stop"}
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
