import type { HistoryEntry } from "@loadpath/contracts"
import type { StudySnapshot } from "../protocol"

/**
 * An agent's batch (several commands in one call) played back one step at a time: the cursor
 * visits each target and each new tree row arrives with its step, instead of the whole setup
 * landing in one frame. Rows are tree node ids (lib/tree-model): "part", "name-<set>", item ids.
 */
export interface PlaybackStep {
  readonly entry: HistoryEntry
  /** The row this step brings or changes, if any. */
  readonly reveal: string | null
}

export interface Playback {
  readonly steps: readonly PlaybackStep[]
  /** Rows the batch created: hidden until their step plays. */
  readonly hidden: ReadonlySet<string>
}

/** The gap between steps: long enough to follow, short enough not to stall the agent's story. */
export const PLAYBACK_STEP_MS = 400

const CREATES = {
  "support.add": "support",
  "load.add": "load",
  "mesh.refine": "refine",
} as const

const PART_COMMANDS: ReadonlySet<string> = new Set(["material.assign", "geometry.import"])

export function planPlayback(
  before: StudySnapshot | null,
  after: StudySnapshot,
  entries: readonly HistoryEntry[],
): Playback {
  const known = new Set(before?.items.map((i) => i.id))
  const knownSets = new Set(before?.selections.map((s) => s.name))
  const fresh = after.items.filter((i) => !known.has(i.id))
  const taken = new Set<string>()
  const hidden = new Set<string>()
  const steps = entries.map((entry): PlaybackStep => {
    const cmd = entry.cmd as { readonly cmd: string; readonly name?: string; readonly id?: string }
    const kind = CREATES[cmd.cmd as keyof typeof CREATES] as string | undefined
    if (kind !== undefined) {
      const made = fresh.find((i) => i.kind === kind && !taken.has(i.id))
      if (made) {
        taken.add(made.id)
        hidden.add(made.id)
      }
      return { entry, reveal: made?.id ?? null }
    }
    if (cmd.cmd === "selection.name" && cmd.name !== undefined) {
      const row = `name-${cmd.name}`
      if (!knownSets.has(cmd.name)) hidden.add(row)
      return { entry, reveal: row }
    }
    if (PART_COMMANDS.has(cmd.cmd)) return { entry, reveal: "part" }
    if (cmd.id !== undefined) return { entry, reveal: cmd.id }
    return { entry, reveal: null }
  })
  return { steps, hidden }
}
