import { Button } from "@/components/ui/button"
import { exec } from "../../state/session-store"

/**
 * The results saved with the study could not be opened with it (a damaged file, another version
 * of the part): the dock says so in the session's words and offers the run that brings them back.
 */
export function ResultsNote({ note, running }: { note: string; running: boolean }) {
  return (
    <section
      aria-label="Results"
      className="flex items-center justify-between gap-3 px-4 py-3.5 text-sm"
    >
      <p className="min-w-0 text-pretty">{note}</p>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        disabled={running}
        onClick={() => void exec({ cmd: "study.run" })}
      >
        Run
      </Button>
    </section>
  )
}
