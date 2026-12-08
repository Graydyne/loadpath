import { Icon } from "../icon"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tip } from "@/components/common/Tip"
import { runCommand } from "@/components/shell/command-context"
import { Spinner } from "@/components/ui/spinner"
import { DEFAULT_SAMPLE_COMMAND, SAMPLE } from "@/lib/commands"
import { cn } from "@/lib/utils"
import { useSession } from "@/state/session-store"

/**
 * Shown in the viewport when no part is open: one line, one button (DESIGN.md), and the sample as
 * a plain link, all centred. While an import is on its way both are disabled and the link's place
 * says so with the one spinner (layout audit S2: 1.5 s with no feedback). Drag-and-drop is handled
 * by the workspace; Link SolidCraft lives in the command bar menus and the palette.
 */
export function EmptyState({ dragging }: { dragging: boolean }) {
  const importing = useSession((s) => s.importing)
  return (
    // A file over the view tints the whole view, the drop target: no box drawn around the words.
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
            Open a STEP file, or drop one here.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="max-w-none items-center gap-2">
          <Tip label="Open a STEP file" shortcut="mod+o">
            <Button
              size="lg"
              disabled={importing}
              focusableWhenDisabled
              onClick={() => runCommand("geometry.open")}
            >
              Open a STEP file
            </Button>
          </Tip>
          {/* The link's 28px line also holds the drop hint and the opening state: no shift. */}
          {dragging ? (
            <p className="flex h-7 items-center gap-2 font-medium text-brand-ink">
              <Icon name="upload" size="sm" /> Drop to open
            </p>
          ) : importing ? (
            // Shown after the spinner's 300ms grace, like the spinner itself.
            <p className="spinner-delay flex h-7 items-center gap-2">
              <Spinner label="Opening the part" /> Opening the part
            </p>
          ) : (
            <Button
              variant="link"
              className="h-7 px-0"
              onClick={() => runCommand(DEFAULT_SAMPLE_COMMAND)}
            >
              or open the sample {SAMPLE.title}
            </Button>
          )}
        </EmptyContent>
      </div>
    </Empty>
  )
}
