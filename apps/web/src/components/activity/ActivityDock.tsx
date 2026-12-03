import { History, RotateCcw } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  activityItems,
  activityPill,
  atOf,
  bylineOf,
  filterActivity,
  groupActivity,
  idOf,
  type ActivityFilter,
  type ActivityGroup,
  type ActivityItem,
} from "../../lib/activity"
import { plural } from "@loadpath/contracts"
import { formatClock } from "../../lib/format"
import { BADGE } from "../../lib/verdict"
import type { StudySnapshot } from "../../protocol"
import { entryText, rollBackTo, undoFrom, useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { AgentGlyph, PersonGlyph } from "../icons"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { cn } from "@/lib/utils"

/** One line of text for an item: the same sentence the feed and the pill show. */
function itemText(item: ActivityItem): string {
  if (item.kind === "change") return entryText(item.entry)
  if (item.kind === "run")
    return `Run finished: ${item.summary.verdict.headline.replace(/\.$/, "")}, ${BADGE[item.summary.quality.badge].label.toLowerCase()}`
  if (item.kind === "run-failed") return `Run failed: ${item.error.message}`
  if (item.kind === "run-cancelled") return `${item.by.name} cancelled the run`
  return item.direction === "undo"
    ? "Undid a change"
    : item.direction === "redo"
      ? "Redid a change"
      : "Opened a study"
}

function Row({ item, rollBack }: { item: ActivityItem; rollBack: string | null }) {
  return (
    <li className="group/row flex min-h-7 items-start gap-2 rounded-md py-1 pr-1 pl-2 hover:bg-hover">
      <span
        className={cn(
          "min-w-0 flex-1 text-xs text-pretty",
          item.kind === "run-failed" ? "text-fail" : "text-foreground",
        )}
      >
        {itemText(item)}
      </span>
      {rollBack ? (
        <Tip label="Roll back to here" detail="Undo every change made after this one.">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Roll back to here"
            onClick={() => void rollBackTo(rollBack)}
            className="-my-0.5 text-dim opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
          >
            <RotateCcw />
          </Button>
        </Tip>
      ) : null}
      <span className="tnum shrink-0 pt-px text-caption text-faint">{formatClock(atOf(item))}</span>
    </li>
  )
}

function GroupBlock({ g, newest }: { g: ActivityGroup; newest: string | undefined }) {
  const agent = g.author?.kind === "agent"
  const first = g.changes[0]
  return (
    <li>
      <div className="flex h-7 items-center gap-2 pr-1 pl-2">
        {g.author ? <AuthorBadge author={g.author} /> : null}
        <span className={cn("text-xs font-medium", agent ? "text-agent-ink" : "text-foreground")}>
          {g.author?.name ?? "Loadpath"}
        </span>
        <span className="flex-1" />
        {agent && g.atTail && first !== undefined ? (
          <Button
            size="xs"
            variant="ghost"
            className="text-agent-ink"
            onClick={() => void undoFrom(first)}
          >
            <RotateCcw data-icon="inline-start" />
            {g.changes.length === 1
              ? "Undo"
              : `Undo ${plural(g.changes.length, { one: "change", other: "changes" })}`}
          </Button>
        ) : null}
      </div>
      <ul className="grid">
        {g.items.map((it) => {
          // Rolling back to the newest change would undo nothing.
          const id = it.kind === "change" ? it.entry.id : null
          return (
            <Row key={idOf(it)} item={it} rollBack={id !== null && id !== newest ? id : null} />
          )
        })}
      </ul>
    </li>
  )
}

function Feed({ snap, entries }: { snap: StudySnapshot; entries: readonly ActivityItem[] }) {
  const [filter, setFilter] = useState<ActivityFilter>("all")
  const pinned = useRef(true)
  const groups = groupActivity(filterActivity(entries, filter), snap.history)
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
          "max-h-[min(420px,60dvh)] min-h-0 overflow-y-auto overscroll-contain px-1.5 pb-1.5",
          FADE_EDGES,
        )}
      >
        {groups.length > 0 ? (
          <ul className="grid gap-2">
            {groups.map((g) => (
              <GroupBlock key={g.key} g={g} newest={snap.history.at(-1)?.id} />
            ))}
          </ul>
        ) : (
          <p className="px-2 py-1.5 text-xs text-dim">
            Changes you and connected agents make show up here, each one undoable.
          </p>
        )}
      </div>
    </>
  )
}

const GLYPH = {
  agent: <AgentGlyph className="size-4 text-agent" />,
  person: <PersonGlyph className="size-4 text-dim" />,
  history: <History className="size-4 text-dim" />,
} as const

/**
 * Activity as a pill at the bottom right: who did the latest thing, as a sentence after their
 * glyph ("Claude Code set target safety factor 2"), with a pulse while an agent works. Once that is
 * old news the pill fades out of the at-rest layout; hovering the corner, Tab or ⌘J bring it back.
 * It opens the full feed (who did what, roll back, undo an agent's changes) above it.
 */
export function ActivityPill() {
  const snap = useSession((s) => s.snapshot)
  const events = useSession((s) => s.activity)
  const working = useSession((s) => s.agentWorking) && snap?.agents.paused !== true
  const open = useUi((s) => s.activityOpen)
  const setUi = useUi((s) => s.set)
  // The clock the pill reads, re-read when the latest item may have stopped being news. A change
  // newer than it counts as just made, so a stale clock shows news for at most PILL_SETTLE_MS.
  const [now, setNow] = useState(Date.now)
  const items = snap ? activityItems(snap.history, events) : []
  const latest = items.at(-1)
  const pill = activityPill({ latest, now, working, open })
  useEffect(() => {
    if (pill.settlesIn === null) return
    const t = setTimeout(() => setNow(Date.now()), pill.settlesIn)
    return () => clearTimeout(t)
  }, [pill.settlesIn])
  if (!snap) return null
  return (
    <Popover open={open} onOpenChange={(o) => setUi({ activityOpen: o })}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            aria-label="Activity"
            data-shown={pill.shown}
            className={cn(
              "float corner-smooth absolute right-3 bottom-3 z-20 h-9 max-w-[360px] gap-2 rounded-full pr-3.5 pl-3 font-normal",
              "transition-[opacity,background-color] duration-200 ease-out motion-reduce:transition-none",
              "data-[shown=false]:opacity-0 data-[shown=false]:hover:opacity-100 data-[shown=false]:focus-visible:opacity-100",
              working && "text-agent-ink",
            )}
          />
        }
      >
        <span className="relative flex" aria-hidden>
          {GLYPH[pill.glyph]}
          {working ? (
            <span className="absolute -top-0.5 -right-0.5 size-1.5 animate-[agent-pulse_1.2s_ease-in-out_infinite] rounded-full bg-agent" />
          ) : null}
        </span>
        {pill.shown && latest !== undefined ? (
          <span className="min-w-0 truncate text-xs">
            {latest.kind === "change" ? bylineOf(latest.entry) : itemText(latest)}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="flex w-[400px] flex-col gap-0 p-0 duration-[170ms] ease-[cubic-bezier(0.16,1,0.3,1)] data-open:zoom-in-96 data-[side=top]:slide-in-from-bottom-1"
      >
        <Feed snap={snap} entries={items} />
      </PopoverContent>
    </Popover>
  )
}
