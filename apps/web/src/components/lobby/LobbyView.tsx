import { SAMPLES, SAMPLE_NAMES, type SampleName, type ProjectsView } from "@loadpath/contracts"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import { ActionMenu } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { folderName } from "@/lib/format"
import { gridStep } from "@/lib/projects"
import { cn } from "@/lib/utils"
import { type ProjectActions, ProjectCard } from "./ProjectCard"

/** How a part comes in from the lobby: a STEP file or a sample, into the tab it is on. */
export interface StartActions {
  readonly openStep: () => void
  readonly openSample: (name: SampleName) => void
}

/** Cards drawn at first, and added each time the list scrolls near its end. */
const PAGE = 24

/** The narrowest card; the grid fits as many as the width allows. */
const CARD_MIN = 216
const GAP = 16

/**
 * The lobby: the projects, newest first, to open again, and the ways to start a new one. With no
 * projects yet it is the calm first screen ("Will it hold?"). Search filters as you type; arrows
 * move between cards, Enter opens, "/" goes to the search. A STEP file dropped anywhere opens.
 */
export function LobbyView({
  view,
  listedFor,
  query,
  onQuery,
  now,
  actions,
  start,
  importing,
  dragging,
  revealFolder,
}: {
  view: ProjectsView
  /** The search `view` answers: the last one answered, not always the one in the box. */
  listedFor: string
  query: string
  onQuery: (query: string) => void
  now: number
  actions: ProjectActions
  start: StartActions
  importing: boolean
  dragging: boolean
  /** Show the projects folder in Finder; absent where there is no Finder (the browser). */
  revealFolder?: ((folder: string) => void) | undefined
}) {
  // Two hundred projects draw a page at a time, so the lobby opens at once.
  const [drawn, setDrawn] = useState(PAGE)
  const projects = view.projects.slice(0, drawn)
  const total = view.projects.length
  const more = total > drawn
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const sentinel = end.current
    if (sentinel === null || total <= drawn) return
    const seen = new IntersectionObserver(
      (hits) => {
        if (hits.some((h) => h.isIntersecting)) setDrawn((n) => n + PAGE)
      },
      { rootMargin: "400px" },
    )
    seen.observe(sentinel)
    return () => seen.disconnect()
  }, [total, drawn])
  const [focused, setFocused] = useState(0)
  const [renaming, setRenaming] = useState<string | null>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const grid = useRef<HTMLUListElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const current = Math.min(focused, Math.max(0, projects.length - 1))

  if (projects.length === 0 && listedFor === "")
    return <FirstRun start={start} importing={importing} dragging={dragging} />

  const columns = () => {
    const width = grid.current?.clientWidth ?? CARD_MIN
    return Math.max(1, Math.floor((width + GAP) / (CARD_MIN + GAP)))
  }
  const move = (index: number) => (e: KeyboardEvent<HTMLElement>) => {
    const next = gridStep(index, e.key, columns(), projects.length)
    if (next === null) return
    e.preventDefault()
    setFocused(next)
    const target = projects[next]
    if (target !== undefined) buttons.current.get(target.path)?.focus()
  }

  return (
    // The handler only catches "/" bubbling up from the cards, so the box itself has no role.
    <div
      role="presentation"
      className={cn(
        "absolute inset-0 bg-background transition-colors",
        dragging && "bg-brand-soft",
      )}
      onKeyDown={(e) => {
        if (e.key === "/" && e.target instanceof HTMLElement && e.target.tagName !== "INPUT") {
          e.preventDefault()
          search.current?.focus()
        }
      }}
    >
      <ScrollArea className="h-full">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-5 px-8 pt-7 pb-10">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="mr-auto flex min-w-0 flex-col gap-0.5">
              <h1 className="text-lg font-semibold">Projects</h1>
              {/* The folder by its name only: a full path is noise, and Finder shows the rest. */}
              <p className="flex min-w-0 items-baseline gap-2">
                <span className="truncate">
                  {dragging
                    ? "Drop the STEP file to start a project."
                    : `Every change is saved as you go, in ${folderName(view.folder)}.`}
                </span>
                {dragging || revealFolder === undefined ? null : (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto shrink-0 p-0"
                    onClick={() => revealFolder(view.folder)}
                  >
                    Show in Finder
                  </Button>
                )}
              </p>
            </div>
            <InputGroup className="w-64">
              <InputGroupAddon>
                <Icon name="search" size="md" />
              </InputGroupAddon>
              <InputGroupInput
                ref={search}
                type="search"
                aria-label="Search projects"
                placeholder="Search projects"
                value={query}
                onChange={(e) => onQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query !== "") {
                    e.preventDefault()
                    onQuery("")
                  } else if (e.key === "ArrowDown" || e.key === "Enter") {
                    const first = projects[0]
                    if (first === undefined) return
                    e.preventDefault()
                    setFocused(0)
                    buttons.current.get(first.path)?.focus()
                  }
                }}
              />
            </InputGroup>
            <SampleMenu start={start} disabled={importing} />
            <Tip label="Open a STEP file" shortcut="mod+o">
              <Button disabled={importing} focusableWhenDisabled onClick={start.openStep}>
                {importing ? (
                  <Spinner label="Opening the part" />
                ) : (
                  <Icon name="step-file" size="md" />
                )}
                Open a STEP file
              </Button>
            </Tip>
          </header>
          {projects.length === 0 ? (
            <div className="flex flex-col items-start gap-1 py-10">
              <p className="font-medium">No projects match “{listedFor}”.</p>
              <Button variant="link" className="h-7 px-0" onClick={() => onQuery("")}>
                Show all projects
              </Button>
            </div>
          ) : (
            <ul
              ref={grid}
              aria-label="Projects"
              className="grid gap-4"
              style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN}px, 1fr))` }}
            >
              {projects.map((project, index) => (
                <ProjectCard
                  key={project.path}
                  project={project}
                  now={now}
                  actions={actions}
                  focusable={index === current}
                  renaming={renaming === project.path}
                  onRenaming={(on) => {
                    setRenaming(on ? project.path : null)
                    if (!on) buttons.current.get(project.path)?.focus()
                  }}
                  onKeyDown={move(index)}
                  buttonRef={(el) => {
                    if (el === null) buttons.current.delete(project.path)
                    else buttons.current.set(project.path, el)
                  }}
                />
              ))}
            </ul>
          )}
          {more ? <div ref={end} aria-hidden className="h-px" /> : null}
        </div>
      </ScrollArea>
    </div>
  )
}

function SampleMenu({ start, disabled }: { start: StartActions; disabled: boolean }) {
  return (
    <ActionMenu
      align="end"
      items={SAMPLE_NAMES.map((name) => ({
        label: `Open the ${SAMPLES[name].title}`,
        icon: "sample",
        onSelect: () => start.openSample(name),
      }))}
      trigger={
        <Button variant="outline" disabled={disabled} focusableWhenDisabled>
          <Icon name="sample" size="md" />
          Open a sample
          <Icon name="chevron-down" size="sm" />
        </Button>
      }
    />
  )
}

/**
 * Before the first project: one line, one button, the samples as plain links (DESIGN.md), over
 * the empty view. A file over it tints the whole view, the drop target.
 */
function FirstRun({
  start,
  importing,
  dragging,
}: {
  start: StartActions
  importing: boolean
  dragging: boolean
}) {
  return (
    <Empty
      className={cn("absolute inset-0 rounded-none transition-colors", dragging && "bg-brand-soft")}
    >
      <div
        aria-busy={importing}
        className="flex max-w-full flex-col items-center gap-4 text-center"
      >
        <EmptyHeader className="max-w-none items-center">
          <EmptyTitle className="text-lg">Will it hold?</EmptyTitle>
          <EmptyDescription className="text-foreground">
            Open a STEP file, or drop one here. Every change is saved as you go.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="max-w-none items-center gap-2">
          <Tip label="Open a STEP file" shortcut="mod+o">
            <Button size="lg" disabled={importing} focusableWhenDisabled onClick={start.openStep}>
              Open a STEP file
            </Button>
          </Tip>
          {/* One 28px line for the samples, the drop hint and the opening state: no shift. */}
          {dragging ? (
            <p className="flex h-7 items-center gap-2 font-medium text-brand-ink">
              <Icon name="upload" size="sm" /> Drop to open
            </p>
          ) : importing ? (
            <p className="spinner-delay flex h-7 items-center gap-2">
              <Spinner label="Opening the part" /> Opening the part
            </p>
          ) : (
            <p className="flex h-7 items-center gap-1">
              or open the sample
              {SAMPLE_NAMES.map((name, i) => (
                <span key={name} className="flex items-center gap-1">
                  {i > 0 ? "or the" : null}
                  <Button
                    variant="link"
                    className="h-7 px-0"
                    onClick={() => start.openSample(name)}
                  >
                    {SAMPLES[name].title}
                  </Button>
                </span>
              ))}
            </p>
          )}
        </EmptyContent>
      </div>
    </Empty>
  )
}
