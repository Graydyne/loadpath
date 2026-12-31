import type { ProjectsView } from "@loadpath/contracts"

/** The lobby's projects: not known yet, a session without projects, or listed for a search. */
export type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "none" }
  | { readonly kind: "listed"; readonly query: string; readonly view: ProjectsView }

/**
 * Ask for the projects and show the answer, unless the search has changed since or a later
 * question was answered first. `ask` gives null when it got no answer: the last listing stays.
 */
export function projectListing(
  ask: (query: string) => Promise<ProjectsView | "none" | null>,
  show: (listing: Listing) => void,
): (query: string) => Promise<void> {
  let wanted = ""
  let asked = 0
  let shown = 0
  return async (query) => {
    wanted = query
    asked += 1
    const turn = asked
    const answer = await ask(query)
    if (answer === null || query !== wanted || turn < shown) return
    shown = turn
    show(answer === "none" ? { kind: "none" } : { kind: "listed", query, view: answer })
  }
}
