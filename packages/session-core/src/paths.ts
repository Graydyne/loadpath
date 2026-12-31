import {
  type AgentFolders,
  type Author,
  type LoadpathError,
  isPerson,
  loadpathError,
  tildePath,
} from "@loadpath/contracts"
import { Effect, Result } from "effect"
import { type Core, fileOf } from "./state.ts"

/*
 * Every file path a command names is resolved here, against the study folder when relative, and
 * every path an agent's or a script's command reads or writes is checked here. A person's own
 * actions are never limited, nor is a script in the command line's own process (`scriptFiles`).
 *
 * By default an agent may read any file (geometry.import and study.open overwrite nothing) and
 * write only inside the session's work folder, a folder the host allowed (`allowedRoots`), or the
 * folder of a study file a person chose. A company may set `agentLimits` instead: the only folders
 * an agent may read in, and the only ones it may write in. Loadpath's own folders (`guarded`:
 * settings, agent tokens) are never an agent's to read or write, so it cannot widen its limits.
 * Links and ".." are resolved before any check: a link inside the study folder that points
 * outside it is outside.
 */

/** The folder relative paths resolve against: the study file's, else the session's work folder. */
export const studyDir = (core: Core): string => {
  const file = fileOf(core.file)
  return file === null ? core.config.workDir : core.platform.path.dirname(file.path)
}

/**
 * The absolute path of a file the session itself reads (the part a study links to). A path an
 * agent names goes through `agentRead` instead.
 */
export const resolveRead = (core: Core, path: string): string =>
  core.platform.path.resolve(studyDir(core), path)

const inside = (core: Core, root: string, target: string): boolean => {
  const paths = core.platform.path
  const rel = paths.relative(root, target)
  return rel !== ".." && !rel.startsWith(`..${paths.sep}`) && !paths.isAbsolute(rel)
}

/**
 * `absolute` with every link and ".." resolved. A file that does not exist yet resolves through
 * its nearest folder that does, so a new file under a linked folder is where the link points.
 */
const realOf = async (core: Core, absolute: string): Promise<string> => {
  const paths = core.platform.path
  const rest: string[] = []
  let at = paths.resolve(absolute)
  for (;;) {
    const real = await Effect.runPromise(Effect.option(core.platform.files.realPath(at)))
    if (real._tag === "Some") return paths.join(real.value, ...rest.toReversed())
    const parent = paths.dirname(at)
    if (parent === at) return paths.resolve(absolute)
    rest.push(paths.basename(at))
    at = parent
  }
}

/** The study folder when a person chose it, else the work folder: where an agent may write. */
const agentFolder = (core: Core): string =>
  fileOf(core.file)?.chosenBy === "human" ? studyDir(core) : core.config.workDir

/** The folders an agent may write in now, absolute, the study folder first. */
const writeRoots = (core: Core): readonly string[] => {
  const limit = core.config.agentLimits?.write ?? null
  if (limit !== null) return limit
  const roots = [agentFolder(core), core.config.workDir, ...core.config.allowedRoots]
  return roots.filter((r, i) => roots.indexOf(r) === i)
}

/** Which folders agents may read and write, as the snapshot shows them. */
export const agentFoldersOf = (core: Core): AgentFolders => {
  const limits = core.config.agentLimits
  const write = limits?.write ?? null
  return {
    read: limits?.read ?? null,
    write: write ?? core.config.allowedRoots,
    studyFolder: write === null,
    home: limits?.home ?? null,
  }
}

const home = (core: Core): string | null => core.config.agentLimits?.home ?? null

/** "~/Studies and ~/Shared". */
const folderWords = (core: Core, roots: readonly string[]): string => {
  const words = roots.map((r) => tildePath(r, home(core)))
  return words.length <= 1
    ? (words[0] ?? "no folder")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`
}

type Access = "read" | "write"

const VERB: { readonly [A in Access]: { readonly may: string; readonly did: string } } = {
  read: { may: "read files", did: "open" },
  write: { may: "write", did: "write" },
}

/**
 * Why an agent may not use `absolute`: the folders it may use, in words, and what to do. The full
 * path (and where its links lead) is only in `details`, for the agent's JSON.
 */
const refused = (
  core: Core,
  access: Access,
  absolute: string,
  real: string,
  roots: readonly string[],
): LoadpathError => {
  const name = core.platform.path.basename(absolute)
  const where = folderWords(core, roots)
  const links = real !== core.platform.path.resolve(absolute)
  const relative =
    access === "write" && roots[0] === studyDir(core)
      ? ' (a relative path such as "out/report.html" goes there)'
      : ""
  return loadpathError(
    "PathOutsideStudy",
    `Loadpath may only ${VERB[access].may} inside ${where}, so it did not ${VERB[access].did} ${name}${links ? ", which links to a place outside" : ""}.`,
    `Choose a path inside ${where}${relative}, or ask the user to allow the folder.`,
    { path: absolute, resolved: real, access, allowed: roots },
  )
}

const guardedError = (core: Core, absolute: string, real: string, folder: string) =>
  loadpathError(
    "PathOutsideStudy",
    `${tildePath(folder, home(core))} holds Loadpath's own settings, so an agent may not read or write there.`,
    "Choose a path in the study folder.",
    { path: absolute, resolved: real, guarded: folder },
  )

/** Check one path an agent names against `roots` (null: any folder) and the guarded folders. */
const check = async (
  core: Core,
  access: Access,
  absolute: string,
  roots: readonly string[] | null,
): Promise<Result.Result<string, LoadpathError>> => {
  const real = await realOf(core, absolute)
  for (const folder of core.config.agentLimits?.guarded ?? []) {
    if (inside(core, await realOf(core, folder), real))
      return Result.fail(guardedError(core, absolute, real, folder))
  }
  if (roots === null) return Result.succeed(absolute)
  for (const root of roots) {
    if (inside(core, await realOf(core, root), real)) return Result.succeed(absolute)
  }
  return Result.fail(refused(core, access, absolute, real, roots))
}

/** Whether `author` may use any path. */
const unlimited = (core: Core, author: Author): boolean =>
  isPerson(author) || (author.kind === "script" && core.config.scriptFiles === "any")

/** The absolute path of a file a command reads, refused for an agent outside its folders. */
export const agentRead = (
  core: Core,
  path: string,
  author: Author,
): Promise<Result.Result<string, LoadpathError>> => {
  const absolute = resolveRead(core, path)
  if (unlimited(core, author)) return Promise.resolve(Result.succeed(absolute))
  return check(core, "read", absolute, core.config.agentLimits?.read ?? null)
}

/** The absolute path of a file a command writes, refused for an agent outside its folders. */
export const resolveWrite = (
  core: Core,
  path: string,
  author: Author,
): Promise<Result.Result<string, LoadpathError>> => {
  const absolute = resolveRead(core, path)
  if (unlimited(core, author)) return Promise.resolve(Result.succeed(absolute))
  return check(core, "write", absolute, writeRoots(core))
}
