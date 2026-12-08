import type { ProjectView } from "@loadpath/contracts"
import { type KeyboardEvent, type Ref, useRef, useState } from "react"
import { ActionMenu, type MenuEntry, RowContextMenu } from "@/components/common/menus"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { projectHover, projectLine, projectLines } from "@/lib/projects"
import { cn } from "@/lib/utils"
import { ProjectPicture } from "./ProjectPicture"

/** What a card can ask for; each is a project.* command (or the desktop app's Finder). */
export interface ProjectActions {
  readonly open: (project: ProjectView) => void
  /** Resolves to null when renamed, or the refusal to show under the name. */
  readonly rename: (project: ProjectView, name: string) => Promise<string | null>
  readonly duplicate: (project: ProjectView) => void
  readonly trash: (project: ProjectView) => void
  /** Null where there is no file manager to show it in (a browser). */
  readonly reveal: ((project: ProjectView) => void) | null
}

/**
 * One project in the lobby: its picture, its name, and one line saying its verdict and when it
 * changed. The card is one button (open); its other actions are in the "…" menu and the
 * right-click menu, and on keys (F2 renames, ⌘⌫ moves it to the Trash, Shift+F10 opens the menu).
 */
export function ProjectCard({
  project,
  now,
  actions,
  focusable,
  renaming,
  onRenaming,
  onKeyDown,
  buttonRef,
}: {
  project: ProjectView
  now: number
  actions: ProjectActions
  /** The one card in the tab order (roving focus): arrows move between cards. */
  focusable: boolean
  renaming: boolean
  onRenaming: (on: boolean) => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  buttonRef: Ref<HTMLButtonElement>
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const ok = project.state === "ok"
  const [verdict, when] = projectLines(project, now)
  const items: MenuEntry[] = [
    { label: "Open", icon: "study", disabled: !ok, onSelect: () => actions.open(project) },
    {
      label: "Rename",
      icon: "notes",
      shortcut: "f2",
      disabled: !ok,
      onSelect: () => onRenaming(true),
    },
    {
      label: "Duplicate",
      icon: "copy",
      disabled: !ok,
      onSelect: () => actions.duplicate(project),
    },
    ...(actions.reveal === null
      ? []
      : [
          {
            label: "Show in Finder",
            icon: "folder",
            disabled: project.state === "missing",
            onSelect: () => actions.reveal?.(project),
          } satisfies MenuEntry,
        ]),
    {
      label: "Move to Trash",
      icon: "x",
      shortcut: "mod+backspace",
      danger: true,
      separatorBefore: true,
      disabled: project.state === "missing",
      onSelect: () => actions.trash(project),
    },
  ]

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "F2" && ok) {
      e.preventDefault()
      onRenaming(true)
    } else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey) && project.state !== "missing") {
      e.preventDefault()
      actions.trash(project)
    } else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
      e.preventDefault()
      setMenuOpen(true)
    } else onKeyDown(e)
  }

  return (
    <RowContextMenu items={items}>
      <li className="group/card relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-card">
        <Button
          ref={buttonRef}
          variant="ghost"
          tabIndex={focusable ? 0 : -1}
          title={projectHover(project)}
          aria-label={`${project.name}. ${projectLine(project, now)}`}
          disabled={!ok}
          focusableWhenDisabled
          onClick={() => actions.open(project)}
          onKeyDown={keys}
          className="h-auto w-full flex-col items-stretch gap-0 rounded-none p-0 text-left font-normal whitespace-normal enabled:not-aria-disabled:active:not-aria-[haspopup]:scale-100 aria-disabled:opacity-100"
        >
          <ProjectPicture
            thumbnail={ok ? project.thumbnail : null}
            className="aspect-[3/2] w-full border-b border-line"
          />
          {/* The name's line is kept for the rename field, so renaming never moves the card. */}
          <span className="flex flex-col gap-0.5 px-3 pt-2 pb-2.5">
            <span className={cn("h-6 truncate leading-6 font-medium", renaming && "invisible")}>
              {project.name}
            </span>
            <span className="truncate">{verdict}</span>
            <span className="truncate">{when}</span>
          </span>
        </Button>
        {renaming ? (
          <RenameField
            name={project.name}
            onDone={async (name) => {
              if (name === null || name === project.name) {
                onRenaming(false)
                return null
              }
              const refused = await actions.rename(project, name)
              if (refused === null) onRenaming(false)
              return refused
            }}
          />
        ) : null}
        <ActionMenu
          open={menuOpen}
          onOpenChange={setMenuOpen}
          align="end"
          items={items}
          trigger={
            <Button
              variant="secondary"
              size="icon-sm"
              tabIndex={-1}
              aria-label={`More for ${project.name}`}
              className="absolute top-2 right-2 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 aria-expanded:opacity-100"
            >
              <Icon name="ellipsis" size="md" />
            </Button>
          }
        />
      </li>
    </RowContextMenu>
  )
}

/** The name in place, as Finder renames: Enter keeps it, Esc leaves it, a refusal shows below. */
function RenameField({
  name,
  onDone,
}: {
  name: string
  onDone: (name: string | null) => Promise<string | null>
}) {
  const [value, setValue] = useState(name)
  const [refused, setRefused] = useState<string | null>(null)
  // Enter or Esc ends it once: the blur that follows as the field goes must not rename again.
  const ended = useRef(false)
  const end = async (next: string | null) => {
    if (ended.current) return
    ended.current = true
    const answer = await onDone(next)
    if (answer !== null) ended.current = false
    setRefused(answer)
  }
  const submit = () => end(value.trim())
  return (
    <div className="absolute inset-x-2 bottom-[54px] z-10 flex flex-col gap-1">
      <Input
        autoFocus
        aria-label={`New name for ${name}`}
        aria-invalid={refused !== null}
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setValue(e.currentTarget.value)
          setRefused(null)
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            void submit()
          } else if (e.key === "Escape") {
            e.preventDefault()
            void end(null)
          }
          e.stopPropagation()
        }}
        onBlur={() => void (refused === null ? submit() : end(null))}
        className="h-6 bg-background px-1.5 font-medium"
      />
      {refused !== null ? (
        <p role="alert" className="rounded-md bg-popover px-1.5 py-1 text-destructive shadow-md">
          {refused}
        </p>
      ) : null}
    </div>
  )
}
