import { useRef, useState } from "react"
import { formatTime, plural, authorName, isPerson } from "@loadpath/contracts"
import {
  filterActivity,
  groupActivity,
  idOf,
  type ActivityFilter,
  type ActivityItem,
} from "@/lib/activity"
import { runningRow, TOOL_ROWS_SHOWN, toolRow, type ToolCall, type ToolRow } from "@/lib/tool-rows"
import type { StudySnapshot } from "@/protocol"
import { rollBackTo, undoFrom, useSession } from "@/state/session-store"
import { currentJob } from "@/state/run"
import { Icon } from "@/components/icon"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { RunStages } from "@/components/ui/run-stages"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { RunSteps } from "@/components/verdict/Steps"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { cn } from "@/lib/utils"

/*
 * The Activity feed: one row per action, shaped like prompt-kit's Tool (MIT; the interaction
 * ported onto shadcn Button and Base UI Collapsible, no code copied). The row says what happened
 * in words and how it went; it opens to the call itself.
 */

/** The job going now, as the feed's last row: who started it, its kind and its progress. */
function useRunningRow(): ToolRow | null {
  const busy = useSession((s) => s.snapshot?.run ?? null)
  const run = useSession((s) => s.run)
  const job = busy === null ? null : currentJob(busy, run)
  if (job === null) return null
  const going = run.state === "running" ? run : null
  return runningRow({
    kind: job.kind,
    by: going?.by ?? null,
    // A job is going because the session says so (busy) or this client follows its run.
    startedAt:
      busy?.state === "busy" ? busy.startedAt : new Date(going?.startedAt ?? 0).toISOString(),
    progress: going?.progress?.progress ?? null,
  })
}

/** Who did it: their badge, or the history clock for what Loadpath itself did. */
function Glyph({ author }: { author: ToolRow["author"] }) {
  return author ? (
    <AuthorBadge author={author} focusable={false} />
  ) : (
    <Icon name="history" size="sm" className="text-faint" label="Loadpath" />
  )
}

/** Fades out while the row is hovered, focused or open, so the chevron can take its place. */
const SWAP_OUT =
  "transition-opacity motion-reduce:transition-none group-hover/tool:opacity-0 group-focus-visible/tool:opacity-0 group-aria-expanded/tool:opacity-0"
const SWAP_IN =
  "opacity-0 transition-[opacity,rotate] duration-(--duration-hover) ease-out motion-reduce:transition-none group-hover/tool:opacity-100 group-focus-visible/tool:opacity-100 group-aria-expanded/tool:rotate-90 group-aria-expanded/tool:opacity-100"

/**
 * How the row's action went, at its end: the run's stage while it goes, a quiet check when done,
 * a red cross when it failed. Hovering or focusing the row swaps it for the chevron that opens the
 * call (prompt-kit's Steps swap their icon the same way); open, the chevron stays.
 */
function StatusMark({ row }: { row: ToolRow }) {
  const now = row.steps?.find((s) => s.state === "now")
  const status =
    row.status.kind === "running" ? (
      now ? (
        <RunStages stage={now.stage} />
      ) : (
        <Spinner label="Running" className="text-dim" />
      )
    ) : row.status.kind === "failed" ? (
      <Icon name="x" size="sm" label="Failed" className="text-fail" />
    ) : (
      <Icon name="check" size="sm" label="Done" className="text-dim" />
    )
  return (
    <span className="grid h-5 w-4 shrink-0 place-items-center">
      <span className={cn("col-start-1 row-start-1 flex", SWAP_OUT)}>{status}</span>
      <Icon
        name="chevron-right"
        size="sm"
        className={cn("col-start-1 row-start-1 text-dim", SWAP_IN)}
      />
    </span>
  )
}

/**
 * The call behind a row as the session received it: the command, its arguments on one line and
 * what it answered, and when. Command and arguments are verbatim code; the row above says it in
 * words.
 */
function CallDetails({ call, at }: { call: ToolCall; at: string }) {
  return (
    <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
      <dt className="text-dim">Tool</dt>
      <dd className="min-w-0">
        <code className="font-mono break-words">{call.tool}</code>
      </dd>
      {call.args !== null ? (
        <>
          <dt className="text-dim">Arguments</dt>
          <dd className="min-w-0">
            <code className="font-mono break-words">{call.args}</code>
          </dd>
        </>
      ) : null}
      <dt className="text-dim">Result</dt>
      <dd className="min-w-0 text-pretty break-words">{call.result}</dd>
      <dt className="text-dim">Time</dt>
      <dd className="tnum">{formatTime(at)}</dd>
    </dl>
  )
}

interface Undo {
  readonly from: string
  readonly count: number
  readonly who: string
}

/**
 * One action as a tool row: who, what in plain words and how it went (a failure says why on the
 * row itself); on hover, its time and its action (roll back to here, or undo an agent's latest
 * burst in one step). The row opens to the call; a run going is open and shows its stages.
 */
function ToolRowView({
  row,
  rollBack = null,
  undo = null,
  defaultOpen = row.status.kind === "running",
}: {
  row: ToolRow
  rollBack?: string | null
  undo?: Undo | null
  /** Starts open (the gallery shows one); a running row always does. */
  defaultOpen?: boolean
}) {
  const failed = row.status.kind === "failed" ? row.status.reason : null
  return (
    <li className="group/row rounded-md hover:bg-hover">
      <Collapsible defaultOpen={defaultOpen}>
        {/* A wrapped sentence keeps its glyph, status and actions on its first 20px line. */}
        <div className="flex items-start pr-1">
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                className="group/tool h-auto min-h-7 min-w-0 flex-1 items-start justify-start gap-2 py-1 pr-1 pl-2 text-left font-normal whitespace-normal hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent"
              />
            }
          >
            <span className="flex h-5 w-4 shrink-0 items-center justify-center">
              <Glyph author={row.author} />
            </span>
            <span className="min-w-0 flex-1 py-0.5 text-xs text-pretty break-words text-foreground">
              {row.words}
              {failed !== null ? <span className="text-fail">. Failed: {failed}</span> : null}
            </span>
            <StatusMark row={row} />
          </CollapsibleTrigger>
          {/* One action slot on every row, so every status mark lines up at the end. */}
          <span className="flex h-7 w-6 shrink-0 items-center opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
            {undo ? (
              <Tip
                label={
                  undo.count === 1
                    ? `Undo ${undo.who}'s change`
                    : `Undo ${undo.who}'s ${plural(undo.count, { one: "change", other: "changes" })}`
                }
              >
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Undo ${undo.who}'s changes`}
                  onClick={() => void undoFrom(undo.from)}
                  className="text-agent-ink"
                >
                  <Icon name="undo" size="xs" />
                </Button>
              </Tip>
            ) : rollBack ? (
              <Tip label="Roll back to here">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Roll back to here"
                  onClick={() => void rollBackTo(rollBack)}
                >
                  <Icon name="rotate-ccw" size="xs" />
                </Button>
              </Tip>
            ) : null}
          </span>
        </div>
        <CollapsibleContent className="grid gap-2.5 pt-0.5 pr-2 pb-2 pl-8">
          {row.steps !== null ? <RunSteps steps={row.steps} /> : null}
          <CallDetails call={row.call} at={row.at} />
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

/**
 * The feed: the newest TOOL_ROWS_SHOWN actions (the rest are in the history and the report),
 * filtered, with the job going now as the last row.
 */
export function ActivityFeed({
  snap,
  entries,
  onClose,
  openRow = null,
}: {
  snap: StudySnapshot
  entries: readonly ActivityItem[]
  onClose: () => void
  /** A row to start open, by id (the gallery shows one). */
  openRow?: string | null
}) {
  const [filter, setFilter] = useState<ActivityFilter>("all")
  const pinned = useRef(true)
  const running = useRunningRow()
  const listsRunning =
    running !== null &&
    (filter === "all" || (filter === "agents" && running.author?.kind === "agent"))
  const filtered = filterActivity(entries, filter)
  const older = Math.max(0, filtered.length + (listsRunning ? 1 : 0) - TOOL_ROWS_SHOWN)
  const groups = groupActivity(filtered.slice(older), snap.history)
  const newest = snap.history.at(-1)?.id
  return (
    <>
      <header className="flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3">
        <h2 className="flex-1 font-medium">Activity</h2>
        <ToggleGroup
          aria-label="Filter activity"
          size="sm"
          value={[filter]}
          onValueChange={(v: string[]) => {
            const next = v[0]
            if (next !== "all" && next !== "changes" && next !== "agents") return
            pinned.current = true
            setFilter(next)
          }}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="changes">Changes</ToggleGroupItem>
          <ToggleGroupItem value="agents">Agents</ToggleGroupItem>
        </ToggleGroup>
        <Button variant="ghost" size="icon-sm" aria-label="Close activity" onClick={onClose}>
          <Icon name="x" size="sm" />
        </Button>
      </header>
      <div
        // Follow the newest entry unless the user scrolled up (ref callback: runs every commit).
        ref={(el) => {
          if (el && pinned.current) el.scrollTop = el.scrollHeight
          fadeEdges(el)
        }}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5",
          FADE_EDGES,
        )}
      >
        {older > 0 ? (
          <p className="px-2 py-1.5 text-xs">
            {plural(older, { one: "earlier action is", other: "earlier actions are" })} in the study
            history and the report.
          </p>
        ) : null}
        {groups.length > 0 || listsRunning ? (
          <ul aria-label="Actions" className="grid gap-px">
            {groups.flatMap((g) =>
              g.items.map((it, i) => {
                // Rolling back to the newest change would undo nothing.
                const id = it.kind === "change" ? it.entry.id : null
                const first = g.changes[0]
                // An agent's or a script's latest burst undoes as one step, from its newest row.
                const undo =
                  g.author !== null &&
                  !isPerson(g.author) &&
                  g.atTail &&
                  first !== undefined &&
                  i === g.items.length - 1
                    ? { from: first, count: g.changes.length, who: authorName(g.author) }
                    : null
                return (
                  <ToolRowView
                    key={idOf(it)}
                    row={toolRow(it)}
                    rollBack={id !== null && id !== newest ? id : null}
                    undo={undo}
                    defaultOpen={idOf(it) === openRow}
                  />
                )
              }),
            )}
            {listsRunning ? <ToolRowView key={running.id} row={running} /> : null}
          </ul>
        ) : (
          <p className="px-2 py-1.5 text-xs">
            Changes you and connected agents make show up here, each one undoable.
          </p>
        )}
      </div>
    </>
  )
}
