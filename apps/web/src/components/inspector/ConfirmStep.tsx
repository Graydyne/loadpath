import type { CommandJson, FaceId, Problem, TargetReview } from "@loadpath/contracts"
import { facesPlace } from "@loadpath/study"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemTitle } from "@/components/ui/item"
import { partPlaces } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"

/*
 * The confirm panel: a target a re-import left waiting, said in words (what it was on), with each
 * place it could be on now as a button, the best match first. Hovering a choice shows its faces;
 * choosing sends selection.confirm. No face id reaches the screen.
 */

type ConfirmCommand = Extract<CommandJson, { readonly cmd: "selection.confirm" }>

/** The waiting target a check problem's selection.confirm fix names, with its review. */
export function confirmOf(
  p: Problem,
  snap: StudySnapshot,
): {
  readonly command: ConfirmCommand
  readonly label: string
  readonly review: TargetReview
} | null {
  const command = p.command
  if (command?.cmd !== "selection.confirm") return null
  const ref = command.target
  if ("item" in ref) {
    const item = snap.items.find((i) => i.id === ref.item)
    return item ? { command, label: item.label, review: item.review } : null
  }
  const set = snap.selections.find((s) => s.name === ref.selection)
  return set ? { command, label: `The set ${set.name}`, review: set.review } : null
}

export function ConfirmStep({ problem, snap }: { problem: Problem; snap: StudySnapshot }) {
  const setPreview = useUi((s) => s.setPreview)
  const waiting = confirmOf(problem, snap)
  const places = partPlaces(snap)
  if (waiting === null || waiting.review === null) return null
  const { command, label, review } = waiting
  const say = (faces: readonly string[]) =>
    places === null ? "these faces" : facesPlace(places, faces as readonly FaceId[])
  return (
    <Item role="listitem" size="xs" className="flex-col items-stretch px-0" data-todo="">
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0 font-normal whitespace-normal text-pretty">
          {label} was on {review.was}. Where is it now?
        </ItemTitle>
      </ItemContent>
      <div role="group" aria-label={`Where ${label} goes`} className="flex flex-col gap-0.5">
        {review.candidates.map((c, i) => (
          <Button
            key={c.faces.join()}
            size="sm"
            variant={i === 0 ? "secondary" : "ghost"}
            className="justify-start whitespace-normal text-left"
            onPointerEnter={() => setPreview("combo", c.faces as readonly FaceId[])}
            onPointerLeave={() => setPreview("combo", null)}
            onFocus={() => setPreview("combo", c.faces as readonly FaceId[])}
            onBlur={() => setPreview("combo", null)}
            onClick={() => {
              setPreview("combo", null)
              void exec({ ...command, faces: c.faces } as ConfirmCommand)
            }}
          >
            {i === 0 ? `Best match: ${say(c.faces)}` : say(c.faces)}
          </Button>
        ))}
      </div>
    </Item>
  )
}
