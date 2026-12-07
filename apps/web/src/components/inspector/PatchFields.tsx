import { useId } from "react"
import { type FaceId, formatNumber } from "@loadpath/contracts"
import { NEW_PATCH, type PatchEdit, type TargetJson, patchTarget } from "../../lib/patch"
import { tokenFaces, tokensToSelector } from "../../lib/selection"
import { faceInfoMap } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { useUi } from "../../state/ui-store"
import { GroupRow } from "@/components/common/FieldRow"
import { UnitInput } from "@/components/common/UnitInput"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

const LENGTH = { dimension: "length", sign: "positive" } as const

/** The open panel's patch, or null when the item acts on whole faces. */
const usePatch = (): PatchEdit | null =>
  useUi((s) => (s.mode.kind === "editing" ? (s.mode.patch ?? null) : null))

/**
 * What a fixture or load panel targets: its selection box's faces, or, for a kind that takes
 * one (`patches`), a patch on its one face. `reason` says why a patch cannot be sent yet; null
 * for whole faces (the panel says its own).
 */
export function usePanelTarget(
  snap: StudySnapshot,
  patches: boolean,
): {
  readonly target: TargetJson | null
  readonly reason: string | null
} {
  const pick = useUi((s) => s.pick)
  const opened = usePatch()
  const patch = patches ? opened : null
  if (patch === null) return { target: tokensToSelector(pick), reason: null }
  const faces = faceInfoMap(snap)
  const curved = tokenFaces(pick).some((id: FaceId) => faces.get(id)?.kind !== "plane")
  if (curved) return { target: null, reason: "A patch goes on a flat face: pick one." }
  const sent = patchTarget(patch, pick)
  return "target" in sent
    ? { target: sent.target, reason: null }
    : { target: null, reason: sent.reason }
}

/**
 * Part of a face: "Patch…" turns the panel's faces into a disc or a rectangle on one flat face,
 * centred where the user clicks on it; "Whole face" turns it back.
 */
export function PatchFields() {
  const patch = usePatch()
  const setPatch = useUi((s) => s.setPatch)
  const centreId = useId()
  if (patch === null)
    return (
      <GroupRow label="Area">
        <Button
          size="sm"
          variant="outline"
          className="w-fit"
          onClick={() => setPatch(NEW_PATCH)}
          title="Hold or load part of a flat face: a disc or a rectangle, without editing the CAD."
        >
          Patch…
        </Button>
      </GroupRow>
    )
  const set = (change: Partial<PatchEdit>) => setPatch({ ...patch, ...change })
  const centre =
    patch.center === null ? null : patch.center.map((x) => formatNumber(x, 4)).join(", ")
  return (
    <>
      <GroupRow label="Patch">
        <div className="flex items-center gap-1.5">
          <ToggleGroup
            aria-label="Patch shape"
            variant="outline"
            size="sm"
            value={[patch.shape]}
            onValueChange={(v: string[]) => {
              if (v[0] === "disc" || v[0] === "rectangle") set({ shape: v[0] })
            }}
          >
            <ToggleGroupItem value="disc">Disc</ToggleGroupItem>
            <ToggleGroupItem value="rectangle">Rectangle</ToggleGroupItem>
          </ToggleGroup>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPatch(null)}>
            Whole face
          </Button>
        </div>
      </GroupRow>
      <GroupRow label="Centre (mm)">
        <div className="flex min-w-0 items-center gap-1.5">
          <span id={centreId} className="num min-w-0 flex-1 truncate text-xs">
            {patch.picking ? "Click a point on the face" : (centre ?? "Not set")}
          </span>
          <Button
            size="sm"
            variant={patch.picking ? "secondary" : "outline"}
            aria-describedby={centreId}
            aria-pressed={patch.picking}
            onClick={() => set({ picking: !patch.picking })}
          >
            Pick
          </Button>
        </div>
      </GroupRow>
      {patch.shape === "disc" ? (
        <UnitInput
          label="Radius"
          kind={LENGTH}
          value={patch.radius}
          onChange={(radius) => set({ radius })}
        />
      ) : (
        <>
          <UnitInput
            label="Width"
            kind={LENGTH}
            value={patch.width}
            onChange={(width) => set({ width })}
            help="Along the face's X direction (Y on a face normal to X)."
          />
          <UnitInput
            label="Height"
            kind={LENGTH}
            value={patch.height}
            onChange={(height) => set({ height })}
            help="Across the width, in the face."
          />
        </>
      )}
    </>
  )
}
