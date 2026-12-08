import {
  type ProjectMade,
  type ProjectView,
  type ProjectsView,
  formatAgo,
  projectVerdictText,
} from "@loadpath/contracts"

/*
 * The projects library in words, for agents and terminals: one line per project, newest first,
 * the verdict as the lobby says it.
 */

const projectLine = (p: ProjectView, now: number): string => {
  switch (p.state) {
    case "ok":
      return `${p.name}: ${projectVerdictText(p.verdict)}, changed ${formatAgo(p.changedAt, new Date(now))}. ${p.path}`
    case "missing":
      return `${p.name}: the file is no longer there. ${p.path}`
    case "damaged":
      return `${p.name}: cannot be opened (${p.reason}). ${p.path}`
  }
}

/** "Projects in ~/Documents/Loadpath, newest first:" then one line each, or that there are none. */
export const formatProjects = (view: ProjectsView, now: number = Date.now()): string =>
  view.projects.length === 0
    ? `No projects in ${view.folder} yet. Start one with project.create.`
    : [
        `Projects in ${view.folder}, newest first:`,
        ...view.projects.map((p) => `- ${projectLine(p, now)}`),
      ].join("\n")

/** "Bracket v2 is saved in /…/Bracket v2.loadpath.json." */
export const formatProjectMade = (made: ProjectMade): string =>
  `${made.name} is saved in ${made.path}.`
