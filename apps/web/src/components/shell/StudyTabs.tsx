import { type TabId, type TabView, type TabsView, tabsInOrder } from "@loadpath/contracts"
import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from "react"
import { ActionMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { commandById, chordOf } from "@/lib/commands"
import { tabHover, tabName, tabNote, tabShown } from "@/lib/study-tabs"
import { cn } from "@/lib/utils"
import { exec } from "@/state/session-store"
import { answerClose, closeTab, useTabClose } from "@/state/tab-close"
import { useTabs } from "@/state/tabs-store"
import { Icon } from "../icon"
import { MiddleName } from "@/components/common/MiddleName"

/*
 * The study tabs in the title bar, as SolidCraft's document tabs and VS Code's editor tabs
 * (docs/exemplars/vscode-tabs.md): each tab is a study session. A dot says unsaved changes (×
 * on hover), a spinner a run going, words a failed run. Click shows, middle click or × closes,
 * drag reorders; ← → Home End move between tabs, Delete closes; » lists tabs scrolled away. Every action is a tab.* command,
 * the ones an agent sends.
 */

const show = (tab: TabId) => void exec({ cmd: "tab.switch", tab })
/** Dropping a tab on the one at `to` moves it there. */
const move = (to: number) => (from: TabId) => void exec({ cmd: "tab.move", tab: from, to })

/** The tab's close control: the unsaved dot, which becomes × on hover or focus, or a quiet ×. */
function CloseButton({ tab, shown }: { readonly tab: TabView; readonly shown: boolean }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      tabIndex={-1}
      aria-label={`Close ${tab.title}`}
      onClick={(e) => {
        e.stopPropagation()
        void closeTab(tab.id)
      }}
      className={cn(
        "-mr-1 size-5 text-dim hover:text-foreground",
        // A clean background tab shows × only while pointed at, so names get the room.
        !tab.unsaved && !shown && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
      )}
    >
      {tab.unsaved ? (
        <>
          <span
            aria-hidden
            className="size-2 rounded-full bg-foreground group-hover:hidden group-focus-within:hidden"
          />
          <Icon name="x" size="sm" className="hidden group-hover:block group-focus-within:block" />
        </>
      ) : (
        <Icon name="x" size="sm" />
      )}
    </Button>
  )
}

function Tab(props: {
  readonly tab: TabView
  readonly shown: boolean
  readonly onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void
  readonly onDrop: (from: TabId) => void
}) {
  const { tab, shown } = props
  const [dropping, setDropping] = useState(false)
  const note = tabNote(tab)
  return (
    <Tip label={tab.title} detail={tabHover(tab)}>
      <div
        role="tab"
        aria-label={tabName(tab)}
        id={`study-tab-${tab.id}`}
        aria-selected={shown}
        tabIndex={shown ? 0 : -1}
        data-tab={tab.id}
        draggable
        onClick={() => {
          if (!shown) show(tab.id)
        }}
        // Middle click closes, as in VS Code and SolidCraft.
        onAuxClick={(e) => {
          if (e.button !== 1) return
          e.preventDefault()
          void closeTab(tab.id)
        }}
        onKeyDown={props.onKeyDown}
        onDragStart={(e: DragEvent) => {
          e.dataTransfer.setData("application/x-loadpath-tab", tab.id)
          e.dataTransfer.effectAllowed = "move"
        }}
        onDragOver={(e: DragEvent) => {
          if (!e.dataTransfer.types.includes("application/x-loadpath-tab")) return
          e.preventDefault()
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e: DragEvent) => {
          setDropping(false)
          const from = e.dataTransfer.getData("application/x-loadpath-tab")
          if (from !== "" && from !== tab.id) props.onDrop(from as TabId)
        }}
        className={cn(
          "group flex h-7 max-w-[min(12rem,100%)] min-w-24 shrink-0 cursor-default items-center gap-1.5 rounded-md pr-1.5 pl-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
          shown ? "bg-raised text-foreground" : "text-dim hover:bg-hover hover:text-foreground",
          dropping && "ring-1 ring-ring",
        )}
      >
        {tab.state === "running" ? <Spinner label={`${tab.title} is running`} /> : null}
        <MiddleName name={tab.title} titled={false} className="flex-1" />
        {tab.state === "failed" && note !== null ? (
          <span className="shrink-0 text-xs text-fail">{note}</span>
        ) : null}
        <CloseButton tab={tab} shown={shown} />
      </div>
    </Tip>
  )
}

/** Close, Save or Cancel for a tab the session would not close as asked. */
function CloseQuestionDialog() {
  const asking = useTabClose((s) => s.asking)
  return (
    <Dialog
      open={asking !== null}
      onOpenChange={(open) => {
        if (!open) void answerClose("cancel")
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{asking?.question.title}</DialogTitle>
          <DialogDescription>{asking?.question.detail}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => void answerClose("cancel")}>
            Cancel
          </Button>
          {asking?.question.kind === "unsaved" ? (
            <>
              <Button variant="outline" onClick={() => void answerClose("discard")}>
                Don’t save
              </Button>
              <Button onClick={() => void answerClose("save")}>Save</Button>
            </>
          ) : (
            <Button variant="destructive" onClick={() => void answerClose("discard")}>
              Stop and close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The tab strip for `view`; the title bar renders it only when the session has tabs. */
function StudyTabStrip({ view }: { readonly view: TabsView }) {
  const strip = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const all = tabsInOrder(view).map(tabShown)
  const shownId = view.shown.id

  // The shown tab stays in sight, as VS Code reveals the active editor's tab.
  useEffect(() => {
    strip.current
      ?.querySelector(`[data-tab="${shownId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [shownId])

  // Whether some tabs are scrolled out of the strip: then » lists every tab.
  useEffect(() => {
    const el = strip.current
    if (el === null) return
    const measure = () => setOverflowing(el.scrollWidth > el.clientWidth + 1)
    measure()
    // The strip resizes with the window; tabs come and go and change their names.
    // A narrower strip would leave the shown tab cut off or out of sight.
    const resized = new ResizeObserver(() => {
      measure()
      el.querySelector('[aria-selected="true"]')?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      })
    })
    resized.observe(el)
    const changed = new MutationObserver(measure)
    changed.observe(el, { childList: true, subtree: true, characterData: true })
    return () => {
      resized.disconnect()
      changed.disconnect()
    }
  }, [])

  const focusTab = (id: TabId) =>
    strip.current?.querySelector<HTMLElement>(`[data-tab="${id}"]`)?.focus()

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const tab = all[index]
    if (tab === undefined) return
    const to =
      e.key === "ArrowRight"
        ? all[(index + 1) % all.length]
        : e.key === "ArrowLeft"
          ? all[(index - 1 + all.length) % all.length]
          : e.key === "Home"
            ? all[0]
            : e.key === "End"
              ? all.at(-1)
              : undefined
    if (to !== undefined) {
      e.preventDefault()
      show(to.id)
      focusTab(to.id)
      return
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault()
      void closeTab(tab.id)
    }
  }

  const listed: MenuEntry[] = all.map((tab) => ({
    label: tab.unsaved ? `${tab.title} (unsaved)` : tab.title,
    icon: tab.id === shownId ? "check" : "study",
    onSelect: () => show(tab.id),
  }))
  const newChord = chordOf(commandById("tab.new"))

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <div
        ref={strip}
        role="tablist"
        aria-label="Study tabs"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
        // A vertical wheel scrolls the strip sideways, as VS Code's tab bar does.
        onWheel={(e) => {
          if (strip.current !== null && !e.shiftKey && e.deltaY !== 0)
            strip.current.scrollLeft += e.deltaY
        }}
      >
        {all.map((tab, i) => (
          <Tab
            key={tab.id}
            tab={tab}
            shown={tab.id === shownId}
            onKeyDown={onKeyDown(i)}
            onDrop={move(i)}
          />
        ))}
      </div>
      {overflowing ? (
        <ActionMenu
          align="end"
          trigger={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="All tabs"
              className="shrink-0 text-dim"
            >
              <Icon name="chevron-down" size="sm" />
            </Button>
          }
          items={listed}
        />
      ) : null}
      <Tip label="New tab" {...(newChord === undefined ? {} : { shortcut: newChord })}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="New tab"
          className="shrink-0 text-dim hover:text-foreground"
          onClick={() => void exec({ cmd: "tab.open" })}
        >
          <Icon name="plus" size="sm" />
        </Button>
      </Tip>
      <CloseQuestionDialog />
    </div>
  )
}

/** The study tabs, when the session has them; null for a session of one study. */
export function StudyTabs() {
  const view = useTabs((s) => s.view)
  return view === null ? null : <StudyTabStrip view={view} />
}
