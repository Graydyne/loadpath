import { Fragment, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { ScrollArea } from "@/components/ui/scroll-area"
import type { Way } from "@/lib/gestures"
import { filterSheet, shortcutSheet, type SheetRow } from "@/lib/shortcut-sheet"
import { HERE, keyLabel } from "@/lib/shortcuts"
import { useUi } from "@/state/ui-store"

/** One way to make a shortcut: a cap per key, then what the pointer does. */
function WayKeys({ way }: { way: Way }) {
  return (
    <KbdGroup>
      {way.keys.map((k) => (
        <Kbd key={k}>{keyLabel(k)}</Kbd>
      ))}
      {way.pointer === undefined ? null : <Kbd>{way.pointer}</Kbd>}
    </KbdGroup>
  )
}

/** A row's ways, said "or" between them; two that read the same on this platform show once. */
function Row({ row }: { row: SheetRow }) {
  const seen = new Set<string>()
  const ways = row.ways.filter((w) => {
    const text = [...w.keys.map((k) => keyLabel(k)), w.pointer ?? ""].join(" ")
    if (seen.has(text)) return false
    seen.add(text)
    return true
  })
  return (
    <li className="flex min-h-7 items-center justify-between gap-4">
      <span className="min-w-0">{row.label}</span>
      <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
        {ways.map((w, i) => (
          <Fragment key={i}>
            {i > 0 ? <span>or</span> : null}
            <WayKeys way={w} />
          </Fragment>
        ))}
      </span>
    </li>
  )
}

/**
 * The keyboard shortcuts sheet (`?`, and "Keyboard shortcuts" in the palette and File menu): every
 * command's chord from the registry, the view keys and the mouse, searchable by name or by keys.
 */
export function ShortcutSheet() {
  const open = useUi((s) => s.shortcutsOpen)
  const setOpen = useUi((s) => s.setOpen)
  const navPreset = useUi((s) => s.navPreset)
  const [query, setQuery] = useState("")
  const sections = filterSheet(shortcutSheet(HERE, navPreset), query, HERE.platform)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen("shortcuts", o)
        if (!o) setQuery("")
      }}
    >
      <DialogContent className="gap-3 sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription className="sr-only">
            Every shortcut and mouse gesture, searchable by name or by keys.
          </DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder="Search by name or keys, such as mod z"
          aria-label="Search shortcuts"
        />
        <ScrollArea className="-mx-4 h-[min(520px,60dvh)]">
          <div className="flex flex-col gap-5 px-4 pb-1">
            {sections.length === 0 ? (
              <p>No shortcut matches.</p>
            ) : (
              sections.map((s) => (
                <section key={s.title} aria-label={s.title} className="flex flex-col gap-1">
                  <h3 className="font-medium">{s.title}</h3>
                  <ul className="flex flex-col">
                    {s.rows.map((r) => (
                      <Row key={r.label} row={r} />
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
