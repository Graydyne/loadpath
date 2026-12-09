import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * The unsaved changes an earlier launch left behind: Restore or Discard. Two choices make it a
 * dialog, not a toast (lib/toast.ts: a toast has at most one action). Discard is the quiet choice
 * (outline), Restore the primary one.
 */
export function RestoreDialog(props: {
  readonly question: string | null
  readonly onRestore: () => void
  readonly onDiscard: () => void
}) {
  return (
    <Dialog open={props.question !== null}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{props.question}</DialogTitle>
          <DialogDescription>
            They were not saved when Loadpath last closed. Discarded changes cannot be brought back.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={props.onDiscard}>
            Discard
          </Button>
          <Button onClick={props.onRestore}>Restore</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
