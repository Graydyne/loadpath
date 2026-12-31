import { authorName, personWords } from "@loadpath/contracts"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  activityItems,
  activityPill,
  atOf,
  pillFloor,
  shortByline,
  bylineOf,
  type ActivityItem,
} from "../../lib/activity"
import { VERDICT_WORD } from "@loadpath/study"
import { BADGE } from "../../lib/verdict"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { viewportPhase } from "../../lib/viewport-phase"
import { movedSentence } from "../../lib/history-step"
import { AgentMark } from "@/components/common/AgentMark"
import { useExiting } from "@/components/common/useExiting"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ActivityFeed } from "./ActivityFeed"

/** One line of text for an item: the sentence the feed shows, its author first. */
export function itemText(item: ActivityItem): string {
  if (item.kind === "change") return bylineOf(item.entry)
  if (item.kind === "run")
    return `Run finished: ${item.summary.verdict.headline.replace(/\.$/, "")}, ${BADGE[item.summary.quality.badge].label.toLowerCase()}`
  if (item.kind === "run-failed") return `Run failed: ${personWords(item.error.message)}`
  if (item.kind === "run-cancelled") return `${authorName(item.by)} cancelled the run`
  if (item.kind === "report-shown") return `${authorName(item.by)} opened the report`
  return item.direction === "open"
    ? "Opened a study"
    : movedSentence(item.direction, item.entries, item.by)
}

/** The pill's short form, so it is never cut mid-word: "Run finished: fails". */
function pillText(item: ActivityItem): string {
  if (item.kind === "run") {
    const word = VERDICT_WORD[item.summary.verdict.outcome]
    return word === null ? "Run finished" : `Run finished: ${word.toLowerCase()}`
  }
  if (item.kind === "run-failed") return "Run failed"
  if (item.kind === "change") return shortByline(item.entry)
  return itemText(item)
}

const GLYPH = {
  agent: <AgentMark />,
  person: <Icon name="person" size="md" className="text-dim" />,
  script: <Icon name="script" size="md" className="text-dim" />,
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
        <ActivityFeed snap={snap} entries={items} onClose={() => setOpen("activity", false)} />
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
        "transition-[opacity,background-color] duration-(--duration-fade) ease-out motion-reduce:transition-none",
        "data-[shown=false]:opacity-0 data-[shown=false]:hover:opacity-100 data-[shown=false]:focus-visible:opacity-100",
      )}
    >
      {/* Its least width only grows while the agent is busy, then eases back (usePillFloor). */}
      <span
        ref={sentence}
        className="flex max-w-full items-center gap-2 data-[settling=true]:transition-[min-width] data-[settling=true]:duration-(--duration-move) data-[settling=true]:ease-out motion-reduce:transition-none"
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
