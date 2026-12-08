import {
  type ProjectView,
  type ProjectsView,
  ProjectsViewSchema,
  formatAgo,
  projectVerdictText,
} from "@loadpath/contracts"
import { Option, Schema } from "effect"

/*
 * The projects library as the lobby shows it (components/lobby/). Listing, opening, renaming and
 * the rest are the project.* commands, as an agent sends them; this only decodes and words them.
 */

const decodeProjects = Schema.decodeUnknownOption(ProjectsViewSchema)

/** project.list's value, decoded at the edge; null when it is not one. */
export const projectsOf = (value: unknown): ProjectsView | null =>
  Option.getOrNull(decodeProjects(value))

/** What a project's card says under its name: its verdict, then when it changed (or why not). */
export const projectLines = (project: ProjectView, now: number): readonly [string, string] => {
  switch (project.state) {
    case "ok":
      return [
        projectVerdictText(project.verdict),
        `Changed ${formatAgo(project.changedAt, new Date(now))}`,
      ]
    case "missing":
      return ["Not where it was", "Moved or deleted"]
    case "damaged":
      return ["Can't be opened", `Because ${project.reason}`]
  }
}

/** The same in one line, as a screen reader says the card. */
export const projectLine = (project: ProjectView, now: number): string =>
  projectLines(project, now).join(". ")

/** The hover text of a card: the whole name and where the file is. */
export const projectHover = (project: ProjectView): string => `${project.name}\n${project.path}`

/**
 * Arrow keys over the grid of cards: the index `key` moves focus to, or null when it does not move
 * (an edge, or a key that is not an arrow, Home or End). `columns` is how many fit in a row.
 */
export const gridStep = (
  index: number,
  key: string,
  columns: number,
  count: number,
): number | null => {
  if (count === 0) return null
  const last = count - 1
  const next =
    key === "ArrowRight"
      ? index + 1
      : key === "ArrowLeft"
        ? index - 1
        : key === "ArrowDown"
          ? index + columns
          : key === "ArrowUp"
            ? index - columns
            : key === "Home"
              ? 0
              : key === "End"
                ? last
                : null
  if (next === null || next < 0 || next > last) return null
  return next === index ? null : next
}

/** How often the lobby lists again while it is shown: pictures and other apps' changes arrive. */
export const LOBBY_REFRESH_MS = 2500
