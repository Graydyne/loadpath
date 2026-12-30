import { type Author, isPerson } from "@loadpath/contracts"
import type { StudySnapshot } from "../protocol"

/**
 * The tree rows (node ids, as lib/tree-model names them) an agent changed in its current turn.
 * The agent marker shows only on these: a turn runs while the agent keeps changing the study and
 * ends when a person makes a change.
 */
export type AgentTurn = ReadonlySet<string>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Rows whose content differs between two snapshots: "part", "name-<set>", or an item id. */
function changedRows(prev: StudySnapshot | null, next: StudySnapshot): string[] {
  const out: string[] = []
  if (!prev || !same(prev.material, next.material) || !same(prev.geometry, next.geometry))
    out.push("part")
  const sets = new Map(prev?.selections.map((s) => [s.name, s]))
  for (const s of next.selections) if (!same(sets.get(s.name), s)) out.push(`name-${s.name}`)
  const items = new Map(prev?.items.map((i) => [i.id, i]))
  for (const i of next.items) if (!same(items.get(i.id), i)) out.push(i.id)
  return out
}

export function agentTurnAfter(
  turn: AgentTurn,
  prev: StudySnapshot | null,
  next: StudySnapshot,
): AgentTurn {
  const seen = new Set(prev?.history.map((h) => h.id))
  const fresh = next.history.filter((h) => !seen.has(h.id))
  if (fresh.length === 0) return turn
  if (fresh.some((h) => isPerson(h.author))) return new Set()
  return new Set([...turn, ...changedRows(prev, next)])
}

/** How long after an agent's command lands it still counts as working (its next one is near). */
export const AGENT_BUSY_MS = 1500

/**
 * Whether the agent is working right now: a command just landed, its batch is still playing
 * back, or a job it started is going. A finished run with nothing in flight is idle, even while
 * its turn's markers stay in the tree.
 */
export function agentWorkingNow(i: {
  readonly sinceLastMs: number
  readonly playing: boolean
  readonly agentJob: boolean
}): boolean {
  return i.playing || i.agentJob || i.sinceLastMs < AGENT_BUSY_MS
}

/** Whether the running job is an agent's or a script's: its run events name no person. */
export function isAgentJob(run: { readonly state: string; readonly by?: Author }): boolean {
  return run.state === "running" && run.by !== undefined && !isPerson(run.by)
}
