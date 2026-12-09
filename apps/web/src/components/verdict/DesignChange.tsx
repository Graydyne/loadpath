import { type FollowState, type VerdictDiff, diffLine } from "@loadpath/contracts"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { runCommand } from "../shell/command-context"

/*
 * The study keeps up with the design (session-core follow.ts): how this run's verdict differs from
 * the run before, a part file that changed on disk with the run that reads it, and whether such a
 * change re-runs on its own. The words are the session's, as agents and the report get them.
 */

/** "Since the previous run (the part changed): Safety factor 2.40 → 1.90 (target 2): now fails. …" */
export function VerdictDiffLine({ diff }: { diff: VerdictDiff }) {
  return <p className="tnum text-sm text-pretty">{diffLine(diff)}</p>
}

/**
 * The part's file changed on disk: one row says so and offers the re-import and run, or says the
 * run is on its way when re-runs are automatic.
 */
export function PartChangedRow({
  follow,
  running,
}: {
  follow: FollowState
  /** A run is going: the row offers nothing new. */
  running: boolean
}) {
  const changed = follow.changed
  if (changed === null) return null
  const auto = follow.autoRerun
  return (
    <div className="flex items-center justify-between gap-3" role="status">
      <p className="min-w-0 text-sm text-pretty">
        {auto
          ? `${changed.file} changed on disk. Reading it again and running.`
          : `${changed.file} changed on disk since this run.`}
      </p>
      {auto || running ? null : (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => runCommand("study.reimportRun")}
        >
          Re-import and re-run
        </Button>
      )}
    </div>
  )
}

/** Whether a change to the part's file re-imports and re-runs on its own (study.follow). */
export function FollowToggle({ follow }: { follow: FollowState }) {
  if (follow.watching === null) return null
  return (
    <label className="flex items-center gap-2 text-xs">
      <Checkbox checked={follow.autoRerun} onCheckedChange={() => runCommand("study.follow")} />
      Re-run when the part's file changes
    </label>
  )
}
