import type { RightPanel } from "../../lib/panels"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { VerdictCard } from "../verdict/VerdictCard"
import { FixturePanel } from "./FixturePanel"
import { LoadPanel } from "./LoadPanel"
import { MaterialPanel } from "./MaterialPanel"
import { MeshPanel } from "./MeshPanel"
import { RefinePanel } from "./RefinePanel"
import { SetupGuide } from "./SetupGuide"
import { StudyPanel } from "./StudyPanel"

/**
 * The right dock: the open PropertiesPanel, else the verdict, else the setup checklist. It is not
 * mounted at all when there is nothing to show (lib/panels.ts decides).
 */
export function Inspector({ panel }: { panel: Exclude<RightPanel, null> }) {
  const snap = useSession((s) => s.snapshot)
  const editor = useUi((s) => s.editor)
  if (snap?.geometry.status !== "loaded") return null
  // Keyed by the editor so each open starts from fresh draft state (no syncing effects).
  const key = JSON.stringify(editor)
  let body = null
  if (panel === "editor") {
    if (editor?.kind === "fixture")
      body = <FixturePanel key={key} snap={snap} itemId={editor.itemId} preset={editor.preset} />
    else if (editor?.kind === "load")
      body = <LoadPanel key={key} snap={snap} itemId={editor.itemId} preset={editor.preset} />
    else if (editor?.kind === "material") body = <MaterialPanel key={key} snap={snap} />
    else if (editor?.kind === "mesh") body = <MeshPanel key={key} snap={snap} />
    else if (editor?.kind === "refine")
      body = <RefinePanel key={key} snap={snap} itemId={editor.itemId} />
    else if (editor?.kind === "study") body = <StudyPanel key={key} snap={snap} />
  } else if (panel === "verdict") body = <VerdictCard snap={snap} />
  else body = <SetupGuide snap={snap} />
  return (
    <aside
      aria-label={panel === "editor" ? "Properties" : panel === "verdict" ? "Verdict" : "Setup"}
      data-side="right"
      className="dock corner-smooth panel-enter absolute top-3 right-3 z-20 flex max-h-[calc(100%-4.75rem)] w-[336px] flex-col overflow-hidden rounded-xl"
    >
      {body}
    </aside>
  )
}
