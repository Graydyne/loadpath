import { Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tip } from "@/components/common/Tip"
import { runCommand } from "@/lib/commands"
import { cn } from "@/lib/utils"

/**
 * Shown in the viewport when no part is open: one line, one button (DESIGN.md), and a quiet link
 * to the sample. Drag-and-drop is handled by the workspace; Link SolidCraft lives in the ribbon
 * and the palette.
 */
export function EmptyState({ dragging }: { dragging: boolean }) {
  return (
    <Empty className="absolute inset-0">
      <div
        className={cn(
          "-m-6 flex w-[428px] max-w-full flex-col items-start gap-4 rounded-2xl p-6 transition-shadow",
          dragging && "ring-2 ring-brand ring-offset-4 ring-offset-transparent",
        )}
      >
        <EmptyHeader className="max-w-none items-start text-left">
          <EmptyTitle className="text-lg">Will it hold?</EmptyTitle>
          <EmptyDescription className="text-left">
            Open a STEP file or drop one here to check how the part holds up under load.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="max-w-none items-start gap-2">
          <Tip label="Open a STEP file" shortcut="mod+o">
            <Button size="lg" onClick={() => runCommand("geometry.open")}>
              Open a STEP file
            </Button>
          </Tip>
          {/* While a file is over the window, the drop line takes the link's place: no shift. */}
          {dragging ? (
            <p className="flex h-7 items-center gap-2 font-medium text-brand-ink">
              <Upload className="size-3.5" /> Drop to open
            </p>
          ) : (
            <Button
              variant="link"
              className="h-7 px-0 text-muted-foreground hover:text-brand"
              onClick={() => runCommand("geometry.sample")}
            >
              or open the sample bracket
            </Button>
          )}
        </EmptyContent>
      </div>
    </Empty>
  )
}
