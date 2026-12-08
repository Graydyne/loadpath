import type { ReactNode } from "react"
import type { Author, CommandJson } from "@loadpath/contracts"
import { onTestFinished } from "vitest"
import { render } from "vitest-browser-react"
import { CommandPalette } from "../../src/components/palette/CommandPalette"
import { ShortcutSheet } from "../../src/components/shell/ShortcutSheet"
import { useShortcuts } from "../../src/components/shell/useShortcuts"
import { StudyTree } from "../../src/components/tree/StudyTree"
import { HintLine } from "../../src/components/viewport/HintLine"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { BRACKET_SETUP, mockStudy } from "../../src/gallery/seed"
import { useSession } from "../../src/state/session-store"
import { useUi } from "../../src/state/ui-store"
import { syncViewer } from "../../src/state/viewer-sync"

/*
 * The workspace's chrome on the mock session, without the 3D view (it needs WebGL; picking is
 * tested without it): the study tree, the palette, the shortcut sheet, the hint line and the
 * global shortcuts, as Workspace mounts them.
 */

function Shortcuts({ children }: { children: ReactNode }) {
  useShortcuts()
  return children
}

const FRESH = useUi.getState()

export interface Mounted {
  readonly client: Awaited<ReturnType<typeof mockStudy>>
  readonly screen: Awaited<ReturnType<typeof render>>
  /** Run a command as an agent would, through the session. */
  readonly agent: (cmd: CommandJson) => Promise<unknown>
}

/** Mount the chrome on a fresh mock study set up with `commands` (the sample bracket's by default). */
export async function mountChrome(
  commands: readonly CommandJson[] = BRACKET_SETUP,
  { treeHeight }: { readonly treeHeight?: number } = {},
): Promise<Mounted> {
  localStorage.clear()
  useUi.setState(FRESH, true)
  const client = await mockStudy({ commands })
  const stop = syncViewer(client)
  onTestFinished(() => {
    stop()
    client.close()
  })
  const screen = await render(
    <TooltipProvider>
      <Shortcuts>
        <div className="dark relative flex h-[720px] w-[1280px] flex-col bg-canvas text-foreground">
          <div className="flex min-h-0 flex-col" style={treeHeight ? { height: treeHeight } : {}}>
            <StudyTree />
          </div>
          <HintLine right={null} hasResult />
        </div>
        <CommandPalette />
        <ShortcutSheet />
      </Shortcuts>
    </TooltipProvider>,
  )
  const claude: Author = { kind: "agent", name: "Claude" }
  return {
    client,
    screen,
    agent: async (cmd) => {
      const r = await client.execute(cmd, claude)
      // Let the session's events reach the stores before the test looks.
      await new Promise((ok) => setTimeout(ok, 0))
      return r
    },
  }
}

/** The study's items now, as the session has them. */
export const items = () => useSession.getState().snapshot?.items ?? []
