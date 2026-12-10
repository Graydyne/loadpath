import {
  type Author,
  type LoadpathError,
  type ProjectCommand,
  type ProjectMade,
  type ProjectsView,
  type TabId,
  type TabsView,
  loadpathError,
  projectNameOf,
} from "@loadpath/contracts"
import { Result } from "effect"
import { notForAgents } from "../human-only.ts"
import type { Session } from "../session.ts"
import type { Library } from "./library.ts"

/*
 * The project.* commands, answered by the workspace with the library (library.ts) and its tabs.
 * Every one is what the lobby's buttons send, so a person and an agent get the same result.
 */

/** What the workspace lends: its tabs, as the tab commands see them. */
export interface ProjectTabs {
  readonly library: Library
  /** The open tab whose study is saved in `study`. */
  readonly withFile: (study: string) => { readonly id: TabId; readonly session: Session } | null
  /** Open a tab whose first command is `first` (none: an empty study) and show it, or fail. */
  readonly open: (
    first: unknown,
    author: Author,
  ) => Promise<Result.Result<{ readonly id: TabId; readonly session: Session }, LoadpathError>>
  /** tab.open with a path: shows the tab that has it open, or opens it. */
  readonly openPath: (
    path: string,
    author: Author,
  ) => Promise<Result.Result<TabsView, LoadpathError>>
  /** Close a tab for good: it cannot be reopened (its files went to the Trash). */
  readonly closeForGood: (id: TabId, study: string, author: Author) => Promise<void>
  /** The list was read: draw the pictures it lacks, in the background. */
  readonly listed: () => void
  /** An absolute path: relative ones are in the projects folder. */
  readonly resolve: (path: string) => string
  /** `path` (absolute) if `author` may read or write it (session-core paths.ts), else why not. */
  readonly allowed: (
    access: "read" | "write",
    path: string,
    author: Author,
  ) => Promise<Result.Result<string, LoadpathError>>
}

/** The first refusal of `checks`, or null when `author` may touch every path. */
const refusal = async (
  tabs: ProjectTabs,
  author: Author,
  checks: readonly (readonly ["read" | "write", string])[],
): Promise<LoadpathError | null> => {
  for (const [access, path] of checks) {
    const allowed = await tabs.allowed(access, path, author)
    if (Result.isFailure(allowed)) return allowed.failure
  }
  return null
}

export type ProjectAnswer = ProjectsView | TabsView | ProjectMade

const noHome = (name: string | undefined): LoadpathError =>
  name === undefined
    ? loadpathError(
        "WriteFailed",
        "The project could not be saved in the projects folder.",
        "Check that the projects folder exists and can be written to.",
      )
    : loadpathError(
        "InvalidCommand",
        `There is already a project called ${name}.`,
        "Choose another name.",
        { path: ["name"] },
      )

/** A run writes beside its study's file, so a project whose tab runs a job stays where it is. */
const stillRunning = (open: { readonly session: Session } | null): LoadpathError | null => {
  const run = open?.session.snapshot().run
  return run?.state !== "busy"
    ? null
    : loadpathError(
        "Busy",
        `This project's ${run.kind} is still going, and it writes beside the project's file.`,
        "Wait for it to finish, or cancel it, then try again.",
      )
}

export const projectCommand = async (
  tabs: ProjectTabs,
  command: ProjectCommand,
  author: Author,
): Promise<Result.Result<ProjectAnswer, LoadpathError>> => {
  const { library } = tabs
  switch (command.cmd) {
    case "project.list": {
      const listed = await library.list(command.query)
      tabs.listed()
      return Result.succeed(listed)
    }
    case "project.open": {
      const path = tabs.resolve(command.path)
      const opened = await tabs.openPath(path, author)
      if (Result.isSuccess(opened)) await library.remember(path)
      return opened
    }
    case "project.create": {
      const first =
        command.step !== undefined
          ? { cmd: "geometry.import", path: tabs.resolve(command.step) }
          : { cmd: "study.sample", name: command.sample }
      const opened = await tabs.open(first, author)
      if (Result.isFailure(opened)) return Result.fail(opened.failure)
      const { session } = opened.success
      if (session.autosave === null) return Result.fail(noHome(undefined))
      // A sample with a study is saved already; a part alone gets its home now.
      const saved = session.snapshot().file
      const home = saved ?? (await session.autosave.flush(command.name))
      if (home === null) return Result.fail(noHome(command.name))
      const name = command.name
      if (saved !== null && name !== undefined && projectNameOf(saved) !== name) {
        const target = await library.renameTarget(saved, name)
        if (Result.isFailure(target)) return Result.fail(target.failure)
        const moved = await session.autosave.relocate(target.success, (from) =>
          library.move(from, target.success),
        )
        if (Result.isFailure(moved)) return Result.fail(moved.failure)
        return Result.succeed({ path: target.success, name })
      }
      return Result.succeed({ path: home, name: projectNameOf(home) })
    }
    case "project.rename": {
      const path = tabs.resolve(command.path)
      const target = await library.renameTarget(path, command.name)
      if (Result.isFailure(target)) return Result.fail(target.failure)
      const made = { path: target.success, name: projectNameOf(target.success) }
      if (target.success === path) return Result.succeed(made)
      const refused = await refusal(tabs, author, [
        ["write", path],
        ["write", target.success],
      ])
      if (refused !== null) return Result.fail(refused)
      const open = tabs.withFile(path)
      const running = stillRunning(open)
      if (running !== null) return Result.fail(running)
      const moved =
        open !== null && open.session.autosave !== null
          ? await open.session.autosave.relocate(target.success, (from) =>
              library.move(from, target.success),
            )
          : await library.move(path, target.success)
      return Result.isFailure(moved) ? Result.fail(moved.failure) : Result.succeed(made)
    }
    case "project.duplicate": {
      const path = tabs.resolve(command.path)
      const refused = await refusal(tabs, author, [
        ["read", path],
        ["write", tabs.resolve(".")],
      ])
      if (refused !== null) return Result.fail(refused)
      // An open project is copied as it is now.
      await tabs.withFile(path)?.session.autosave?.flush()
      return library.duplicate(path, command.name)
    }
    case "project.delete": {
      if (author.kind === "agent") return Result.fail(notForAgents(command.cmd))
      const path = tabs.resolve(command.path)
      const open = tabs.withFile(path)
      const running = stillRunning(open)
      if (running !== null) return Result.fail(running)
      if (open !== null) await tabs.closeForGood(open.id, path, author)
      const trashed = await library.trash(path)
      if (Result.isFailure(trashed)) return Result.fail(trashed.failure)
      return Result.succeed(await library.list())
    }
  }
}
