import type { FaceId, ItemSnapshot } from "@loadpath/contracts"
import type { ProposalSnapshot, StudySnapshot } from "../protocol"

/*
 * What the app shows of the session's proposal: a pending one always (ghosts on the model and the
 * proposal panel), a rejected or dropped one until the person closes it, an accepted one never
 * (its changes are in the tree and the history).
 */

export type ShownProposal = ProposalSnapshot & {
  readonly status: Exclude<ProposalSnapshot["status"], { readonly state: "accepted" }>
}

export function shownProposal(
  snap: Pick<StudySnapshot, "proposal"> | null,
  dismissed: string | null,
): ShownProposal | null {
  const p = snap?.proposal ?? null
  if (p === null) return null
  const { status } = p
  if (status.state === "accepted") return null
  if (status.state !== "pending" && p.id === dismissed) return null
  return { ...p, status }
}

/** The proposal whose items are drawn as ghosts: only one still waiting for an answer. */
export const pendingProposal = (snap: Pick<StudySnapshot, "proposal"> | null) =>
  snap?.proposal?.status.state === "pending" ? snap.proposal : null

/** One proposed change as the panel lists it, and where it acts. */
export interface ProposedChange {
  readonly entry: number
  readonly sentence: string
  /** The support, load or refinement it sets; null for the material, the mesh and the criteria. */
  readonly item: string | null
  /** Its faces on the part; none for a change to the whole study. */
  readonly faces: readonly FaceId[]
}

/** The number of a history entry's id ("h-12"). */
const entryNumber = (id: string) => Number(id.slice(2))

/** The number of the entry that set a line of the setup; 0 for one nothing set. */
const setIn = (line: ProposalSnapshot["intent"][number]) =>
  line.setBy === null ? 0 : entryNumber(line.setBy.entry)

/**
 * The proposal as a list to approve: exactly one line for each change it counts, and the rest of
 * the setup, which stays as it is. A change is said by the setup lines it sets, or in its own
 * words when it sets none (a mesh size, an item removed, a value a later change replaces).
 */
export function proposedChanges(
  p: Pick<ProposalSnapshot, "changes" | "commands" | "intent" | "items">,
  snap: Pick<StudySnapshot, "history" | "items">,
): { readonly changes: readonly ProposedChange[]; readonly rest: readonly string[] } {
  const before = snap.history.length
  const find = (id: string): ItemSnapshot | undefined =>
    p.items.find((i) => i.id === id) ?? snap.items.find((i) => i.id === id)
  const changes = p.changes.map((said, i): ProposedChange => {
    const entry = before + 1 + i
    const lines = p.intent.filter((line) => setIn(line) === entry)
    const command = p.commands[i]
    const id =
      lines.find((line) => line.item !== undefined)?.item ??
      (command !== undefined && "id" in command && typeof command.id === "string"
        ? command.id
        : null)
    const item = id === null ? undefined : find(id)
    return {
      entry,
      sentence: lines.length > 0 ? lines.map((l) => l.sentence).join(" ") : `${said}.`,
      item: item?.id ?? null,
      faces: (item?.faces ?? []) as readonly FaceId[],
    }
  })
  return { changes, rest: p.intent.filter((l) => setIn(l) <= before).map((l) => l.sentence) }
}
