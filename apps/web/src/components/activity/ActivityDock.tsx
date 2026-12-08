import { useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  activityItems,
  activityPill,
  atOf,
  pillFloor,
  authorOf,
  shortByline,
  bylineOf,
  filterActivity,
  groupActivity,
  idOf,
  type ActivityFilter,
  type ActivityItem,
} from "../../lib/activity"
import { plural } from "@loadpath/contracts"
import { formatTime } from "@loadpath/contracts"
import { VERDICT_WORD } from "@loadpath/study"
import { BADGE } from "../../lib/verdict"
import type { StudySnapshot } from "../../protocol"
import { rollBackTo, undoFrom, useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { viewportPhase } from "../../lib/viewport-phase"
import { movedSentence } from "../../lib/history-step"
import { AgentMark } from "@/components/common/AgentMark"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { useExiting } from "@/components/common/useExiting"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { cn } from "@/lib/utils"

/** One line of text for an item: the sentence the feed shows, its author first. */
export function itemText(item: ActivityItem): string {
  if (item.kind === "change") return bylineOf(item.entry)
  if (item.kind === "run")
    return `Run finished: ${item.summary.verdict.headline.replace(/\.$/, "")}, ${BADGE[item.summary.quality.badge].label.toLowerCase()}`
  if (item.kind === "run-failed") return `Run failed: ${item.error.message}`
  if (item.kind === "run-cancelled") return `${item.by.name} cancelled the run`
  if (item.kind === "report-shown") return `${item.by.name} opened the report`
  return item.direction === "open"
    ? "Opened a study"
    : movedSentence(item.direction, item.entries, item.by)
}

/** The pill's short form, so it is never cut mid-word: "Run finished: fails". */
export function pillText(item: ActivityItem): string {
  if (item.kind === "run") {
    const word = VERDICT_WORD[item.summary.verdict.outcome]
    return word === null ? "Run finished" : `Run finished: ${word.toLowerCase()}`
  }
  if (item.kind === "run-failed") return "Run failed"
  if (item.kind === "change") return shortByline(item.entry)
  return itemText(item)
}

/** One glyph per author: their badge, or the history clock for what Loadpath itself did. */
function Glyph({ item }: { item: ActivityItem }) {
  const author = authorOf(item)
  return author ? (
    <AuthorBadge author={author} focusable={false} />
  ) : (
    <Icon name="history" size="sm" className="text-faint" label="Loadpath" />
  )
}

/**
 * One line per entry: glyph, sentence, then on hover its time and its actions (roll back to here,
 * or undo an agent's latest burst of changes in one step).
 */
function Row({
  item,
  rollBack,
  undo,
}: {
  item: ActivityItem
  rollBack: string | null
  undo: { readonly from: string; readonly count: number; readonly who: string } | null
}) {
  return (
    // A wrapped sentence keeps its glyph and actions on its first line: every part starts on one
    // 20px line, the actions' height.
    <li className="group/row flex min-h-7 items-start gap-2 rounded-md py-1 pr-1 pl-2 hover:bg-hover">
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        <Glyph item={item} />
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 py-0.5 text-xs text-pretty",
          item.kind === "run-failed" ? "text-fail" : "text-foreground",
        )}
      >
        {itemText(item)}
      </span>
      <span className="flex h-5 shrink-0 items-center gap-0.5 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
        <span className="tnum px-1 text-caption">{formatTime(atOf(item))}</span>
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
              className="-my-0.5 text-agent-ink"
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
              className="-my-0.5"
            >
              <Icon name="rotate-ccw" size="xs" />
            </Button>
          </Tip>
        ) : null}
      </span>
    </li>
  )
}

function Feed({
  snap,
  entries,
  onClose,
}: {
  snap: StudySnapshot
  entries: readonly ActivityItem[]
  onClose: () => void
}) {
  const [filter, setFilter] = useState<ActivityFilter>("all")
  const pinned = useRef(true)
  const groups = groupActivity(filterActivity(entries, filter), snap.history)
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
        {groups.length > 0 ? (
          <ul className="grid">
            {groups.flatMap((g) =>
              g.items.map((it, i) => {
                // Rolling back to the newest change would undo nothing.
                const id = it.kind === "change" ? it.entry.id : null
                const first = g.changes[0]
                // An agent's latest burst undoes as one step, from its newest row.
                const undo =
                  g.author?.kind === "agent" &&
                  g.atTail &&
                  first !== undefined &&
                  i === g.items.length - 1
                    ? { from: first, count: g.changes.length, who: g.author.name }
                    : null
                return (
                  <Row
                    key={idOf(it)}
                    item={it}
                    rollBack={id !== null && id !== newest ? id : null}
                    undo={undo}
                  />
                )
              }),
            )}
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

const GLYPH = {
  agent: <AgentMark />,
  person: <Icon name="person" size="md" className="text-dim" />,
  history: <Icon name="history" size="md" className="text-dim" />,
} as const

/**
 * Activity as a pill at the bottom right: who did the latest thing, as a sentence after their
 * glyph ("Claude Code set target safety factor 2"), with a pulse while an agent works. Once that is
 * old news the pill fades out of the at-rest layout; hovering the corner, Tab or ⌘J bring it back.
 * It opens the full feed (who did what, roll back, undo an agent's changes) above it.
 */
/** The width of a box's children, side by side: the box's own width, whatever its min-width. */
const contentWidth = (box: HTMLElement) => {
  const first = box.firstElementChild
  const last = box.lastElementChild
  if (first === null || last === null) return 0
  return Math.ceil(last.getBoundingClientRect().right - first.getBoundingClientRect().left)
}

/**
 * Holds the pill's sentence box at its widest while the agent works or changes keep coming
 * (pillFloor), then lets it settle. Re-measures whenever a child resizes, mounts or goes.
 */
function usePillFloor(working: boolean, latestAt: number | null) {
  const box = useRef<HTMLSpanElement>(null)
  const floor = useRef(0)
  useLayoutEffect(() => {
    const el = box.current
    if (el === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const apply = () => {
      clearTimeout(timer)
      const quietFor = latestAt === null ? Infinity : Date.now() - latestAt
      const next = pillFloor({ floor: floor.current, natural: contentWidth(el), working, quietFor })
      // Growing is at once (the sentence must fit); only settling eases.
      el.dataset.settling = String(next.floor < floor.current)
      floor.current = next.floor
      el.style.minWidth = `${next.floor}px`
      if (next.settlesIn !== null) timer = setTimeout(apply, next.settlesIn)
    }
    const sizes = new ResizeObserver(apply)
    const watch = () => {
      sizes.disconnect()
      for (const child of el.children) sizes.observe(child)
      apply()
    }
    const children = new MutationObserver(watch)
    children.observe(el, { childList: true })
    watch()
    return () => {
      children.disconnect()
      sizes.disconnect()
      clearTimeout(timer)
    }
  }, [working, latestAt])
  return box
}

export function ActivityPill() {
  const snap = useSession((s) => s.snapshot)
  const events = useSession((s) => s.activity)
  const working = useSession((s) => s.agentWorking) && snap?.agents.paused !== true
  const open = useUi((s) => s.activityOpen)
  const setOpen = useUi((s) => s.setOpen)
  // The clock the pill reads, re-read when the latest item may have stopped being news. A change
  // newer than it counts as just made, so a stale clock shows news for at most PILL_SETTLE_MS.
  const [now, setNow] = useState(Date.now)
  const items = snap ? activityItems(snap.history, events) : []
  const latest = items.at(-1)
  // No notice before the thing is done: an import is news once the part is drawn.
  const partLoading = useSession(
    (s) => viewportPhase(s.snapshot, s.geometry, s.geometryLoad) === "loading",
  )
  const pending =
    partLoading && latest?.kind === "change" && latest.entry.cmd.cmd === "geometry.import"
  const pill = activityPill({ latest: pending ? undefined : latest, now, working, open })
  // At rest the pill is its glyph alone, but its sentence stays until the fade has finished.
  const button = useRef<HTMLButtonElement>(null)
  const exiting = useExiting(pill.shown, button)
  const said = (pill.shown || exiting) && latest !== undefined ? pillText(latest) : ""
  const sentence = usePillFloor(working, latest ? Date.parse(atOf(latest)) : null)
  useEffect(() => {
    if (pill.settlesIn === null) return
    const t = setTimeout(() => setNow(Date.now()), pill.settlesIn)
    return () => clearTimeout(t)
  }, [pill.settlesIn])
  if (!snap) return null
  // Open, the feed takes the pill's place at the foot of the right column (Workspace): the dock
  // above shrinks to make room, and the pill does not repeat the feed's newest line under it.
  if (open)
    return (
      <section
        aria-label="Activity"
        className="dock corner-smooth panel-enter mt-auto flex max-h-[min(420px,55%)] min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-xl"
      >
        <Feed snap={snap} entries={items} onClose={() => setOpen("activity", false)} />
      </section>
    )
  return (
    <Button
      ref={button}
      variant="ghost"
      aria-label="Activity"
      aria-expanded={false}
      data-shown={pill.shown}
      onClick={() => setOpen("activity", true)}
      className={cn(
        "float corner-smooth mt-auto h-9 max-w-full min-w-0 gap-2 self-end rounded-full pr-3.5 pl-3 font-normal",
        "transition-[opacity,background-color] duration-200 ease-out motion-reduce:transition-none",
        "data-[shown=false]:opacity-0 data-[shown=false]:hover:opacity-100 data-[shown=false]:focus-visible:opacity-100",
      )}
    >
      {/* Its least width only grows while the agent is busy, then eases back (usePillFloor). */}
      <span
        ref={sentence}
        className="flex max-w-full items-center gap-2 data-[settling=true]:transition-[min-width] data-[settling=true]:duration-200 data-[settling=true]:ease-[cubic-bezier(0.33,1,0.68,1)] motion-reduce:transition-none"
      >
        <span className="flex shrink-0" aria-hidden>
          {pill.glyph === "agent" ? <AgentMark working={working} /> : GLYPH[pill.glyph]}
        </span>
        {said !== "" && latest !== undefined ? (
          <span className="min-w-0 truncate text-xs" title={itemText(latest)}>
            {said}
          </span>
        ) : null}
      </span>
    </Button>
  )
}
