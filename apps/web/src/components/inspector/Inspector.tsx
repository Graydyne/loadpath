import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { RIGHT_PANEL_WIDTH, type RightPanel } from "../../lib/panels"
import { exec, jobOf, useSession } from "../../state/session-store"
import { editorOf } from "../../state/editor"
import { useUi } from "../../state/ui-store"
import { ResultsNote } from "../verdict/ResultsNote"
import { VerdictCard } from "../verdict/VerdictCard"
import { ConnectorPanel } from "./ConnectorPanel"
import { ContactPanel } from "./ContactPanel"
import { FixturePanel } from "./FixturePanel"
import { ItemsPanel } from "./ItemsPanel"
import { LoadPanel } from "./LoadPanel"
import { MaterialPanel } from "./MaterialPanel"
import { MeshPanel } from "./MeshPanel"
import { NotesPanel } from "./NotesPanel"
import { ProposalPanel } from "./ProposalPanel"
import { RefinePanel } from "./RefinePanel"
import { SetupGuide } from "./SetupGuide"
import { StudyPanel } from "./StudyPanel"
import { ThermalPanel } from "./ThermalPanel"

/**
 * The right dock: the open PropertiesPanel, else the verdict, else the setup checklist. It is not
 * mounted at all when there is nothing to show (lib/panels.ts decides).
 */
export function Inspector({ panel }: { panel: Exclude<RightPanel, null> }) {
  const snap = useSession((s) => s.snapshot)
  const running = useSession((s) => jobOf(s)?.kind === "run")
  const editor = useUi((s) => editorOf(s.mode))
  if (snap?.geometry.status !== "loaded") return null
  // Keyed by the editor so each open starts from fresh draft state (no syncing effects).
  const key = JSON.stringify(editor)
  let body = null
  if (panel === "editor") {
    if (editor?.kind === "fixture")
      body = <FixturePanel key={key} snap={snap} target={editor.target} />
    else if (editor?.kind === "load")
      body = <LoadPanel key={key} snap={snap} target={editor.target} />
    else if (editor?.kind === "thermal")
      body = <ThermalPanel key={key} snap={snap} target={editor.target} />
    else if (editor?.kind === "material") body = <MaterialPanel key={key} snap={snap} />
    else if (editor?.kind === "mesh") body = <MeshPanel key={key} snap={snap} />
    else if (editor?.kind === "refine")
      body = <RefinePanel key={key} snap={snap} target={editor.target} />
    else if (editor?.kind === "study") body = <StudyPanel key={key} snap={snap} />
    else if (editor?.kind === "contact")
      body = <ContactPanel key={key} snap={snap} id={editor.interface} />
    else if (editor?.kind === "connector")
      body = <ConnectorPanel key={key} snap={snap} id={editor.id} />
    else if (editor?.kind === "items") body = <ItemsPanel key={key} snap={snap} ids={editor.ids} />
  } else if (panel === "proposal") body = <ProposalPanel snap={snap} answer={exec} />
  else if (panel === "notes") body = <NotesPanel snap={snap} send={exec} />
  else if (panel === "verdict") body = <VerdictCard snap={snap} />
  else if (panel === "resultsNote")
    body = <ResultsNote note={snap.resultsNote ?? ""} running={running} />
  else body = <SetupGuide snap={snap} />
  return <Dock panel={panel}>{body}</Dock>
}

const DOCK_LABEL: Readonly<Record<Exclude<RightPanel, null>, string>> = {
  editor: "Properties",
  proposal: "Proposal",
  notes: "Review notes",
  verdict: "Verdict",
  guide: "Setup",
  resultsNote: "Results",
}

/** The right dock's frame, sized by the right overlay column (Workspace). */
export function Dock({
  panel,
  children,
}: {
  panel: Exclude<RightPanel, null>
  children: ReactNode
}) {
  return (
    <aside
      aria-label={DOCK_LABEL[panel]}
      data-side="right"
      // It shrinks to make room for the activity feed, and scrolls what no longer fits rather than
      // cut it off. A properties panel takes the column's full
      // height whatever it holds, so its OK and Cancel never move when a tab, a type or an error
      // line changes what is above them (layout audit A2-A5). Stacked under the tree, it is as wide
      // as the column allows, up to the right column's width.
      style={{ maxWidth: RIGHT_PANEL_WIDTH }}
      className={cn(
        "dock corner-smooth panel-enter flex min-h-0 w-full shrink flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl",
        (panel === "editor" || panel === "notes") && "grow",
      )}
    >
      {children}
    </aside>
  )
}
