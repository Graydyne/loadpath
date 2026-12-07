import { Button } from "@/components/ui/button"
import { meshFailureOf } from "@/lib/mesh-failure"
import { facesToTokens } from "@/lib/selection"
import type { ExecError } from "@/protocol/rpc"
import { useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"

/**
 * Where a meshing failure happened, under the run error: hovering shows those faces on the part,
 * and Refine here opens a mesh control on them. Nothing for any other error.
 */
export function MeshFailure({ error }: { error: ExecError }) {
  const setPreview = useUi((s) => s.setPreview)
  const openEditor = useUi((s) => s.openEditor)
  const snap = useSession((s) => s.snapshot)
  const failure = meshFailureOf(error)
  if (failure === null) return null
  const { faces } = failure
  return (
    <div
      className="flex items-center justify-between gap-2 pt-1"
      onPointerEnter={() => setPreview("failure", faces)}
      onPointerLeave={() => setPreview("failure", null)}
    >
      <p className="text-xs">
        {failure.likely ? "Likely at " : "At "}
        {failure.places.join("; ")}.
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={snap === null}
        onClick={() => {
          if (snap === null) return
          setPreview("failure", null)
          openEditor({ kind: "refine", target: { new: "refine" } }, facesToTokens(faces, snap))
        }}
      >
        Refine here
      </Button>
    </div>
  )
}
