import type { ReactNode } from "react"
import { CopyStudyDialog, CopyStudyView, type CopyPhase } from "@/components/shell/CopyStudyDialog"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/* The "Copy study" dialog (study.copy): the form, a type that leaves items out, the answer, a refusal. */

const nothing = () => {}

function Room({ children }: { children: ReactNode }) {
  return <div style={{ height: 640 }}>{children}</div>
}

/** One phase of the dialog's content, open over the sample bracket's study. */
function Phase({ phase }: { phase: CopyPhase }) {
  const snap = useSession((s) => s.snapshot)
  if (snap === null) return null
  return (
    <Dialog open>
      <DialogContent className="sm:max-w-[480px]">
        <CopyStudyView
          phase={phase}
          snap={snap}
          onChange={nothing}
          onSubmit={nothing}
          onClose={nothing}
        />
      </DialogContent>
    </Dialog>
  )
}

const FORM = { kind: "form", busy: false, refused: null } as const

export const entries: readonly GalleryEntry[] = [
  {
    id: "dialog-copy-study",
    area: "chrome",
    component: "CopyStudyDialog",
    state: "empty: same type",
    width: 1248,
    render: () => (
      <Seeded
        setup={async () => {
          await mockStudy()
          useUi.setState({ copyStudyOpen: true })
        }}
      >
        <Room>
          <CopyStudyDialog />
        </Room>
      </Seeded>
    ),
  },
  {
    id: "dialog-copy-study-type-change",
    area: "chrome",
    component: "CopyStudyDialog",
    state: "type change: a frequency study leaves the loads out",
    width: 1248,
    render: () => (
      <Seeded setup={() => mockStudy().then(nothing)}>
        <Room>
          <Phase phase={{ ...FORM, name: "Bracket frequency", type: "modal" }} />
        </Room>
      </Seeded>
    ),
  },
  {
    id: "dialog-copy-study-done",
    area: "chrome",
    component: "CopyStudyDialog",
    state: "done: what the copy left out",
    width: 1248,
    render: () => (
      <Seeded setup={() => mockStudy().then(nothing)}>
        <Room>
          <Phase
            phase={{
              kind: "done",
              copied: {
                path: "/Users/maya/brackets/bracket-frequency.loadpath.json",
                name: "Bracket frequency",
                analysis: "modal",
                kept: ["Fixed-1"],
                dropped: [
                  "Force-1, Force 500 N on hole3, −Z: a frequency study does not use loads.",
                  "The 2 safety factor target: a frequency study does not judge by it.",
                ],
                problems: [],
              },
            }}
          />
        </Room>
      </Seeded>
    ),
  },
  {
    id: "dialog-copy-study-refused",
    area: "chrome",
    component: "CopyStudyDialog",
    state: "error: the session refused the copy",
    width: 1248,
    render: () => (
      <Seeded setup={() => mockStudy().then(nothing)}>
        <Room>
          <Phase
            phase={{
              ...FORM,
              name: "Static study",
              type: "static",
              refused:
                "/Users/maya/brackets/static-study.loadpath.json is the open study's own file; a copy needs a file of its own. Give another path.",
            }}
          />
        </Room>
      </Seeded>
    ),
  },
]
