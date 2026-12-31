import type { ProjectsView } from "@loadpath/contracts"
import { expect, it } from "vitest"
import { page } from "vitest/browser"
import { render } from "vitest-browser-react"
import { LobbyView } from "../../src/components/lobby/LobbyView"
import { TooltipProvider } from "../../src/components/ui/tooltip"

const nothing = () => undefined
const NO_MATCH: ProjectsView = { folder: "/Users/maya/Documents/Loadpath", projects: [] }

// The search was cleared and its answer not here yet: the empty result of the old search read as
// "no projects at all", so the first-run screen flashed and took the search box with it.
it("says what a search found until the next answer, never that there are no projects", async () => {
  await render(
    <TooltipProvider>
      <div className="relative h-[600px] w-[1200px]">
        <LobbyView
          view={NO_MATCH}
          listedFor="gear"
          query=""
          onQuery={nothing}
          now={0}
          actions={{
            open: nothing,
            rename: () => Promise.resolve(null),
            duplicate: nothing,
            trash: nothing,
            reveal: null,
          }}
          start={{ openStep: nothing, openSample: nothing }}
          importing={false}
          dragging={false}
        />
      </div>
    </TooltipProvider>,
  )
  await expect.element(page.getByText("No projects match “gear”.")).toBeVisible()
  await expect.element(page.getByRole("searchbox", { name: "Search projects" })).toBeVisible()
})
