import { type Author, type LoadpathError, loadpathError } from "@loadpath/contracts"
import { Result } from "effect"
import { type Core, fileOf } from "./state.ts"

/*
 * Every file path a command names is resolved here, against the study folder when relative.
 * Reading (geometry.import, study.open) cannot overwrite anything, so anyone may read any file.
 * A person may also write anywhere; an agent writes (study.save, report.export) only inside the
 * session's work folder, a folder the host allowed (`allowedRoots`), or the folder of a study
 * file a person chose. Opening a study from elsewhere does not let an agent write next to it.
 */

/** The folder relative paths resolve against: the study file's, else the session's work folder. */
export const studyDir = (core: Core): string => {
  const file = fileOf(core.file)
  return file === null ? core.config.workDir : core.platform.path.dirname(file.path)
}

/** The absolute path of a file a command reads. */
export const resolveRead = (core: Core, path: string): string =>
  core.platform.path.resolve(studyDir(core), path)

const inside = (core: Core, root: string, target: string): boolean => {
  const paths = core.platform.path
  const rel = paths.relative(root, target)
  return rel !== ".." && !rel.startsWith(`..${paths.sep}`) && !paths.isAbsolute(rel)
}

/** The study folder when a person chose it, else the work folder: where an agent may write. */
const agentFolder = (core: Core): string =>
  fileOf(core.file)?.chosenBy === "human" ? studyDir(core) : core.config.workDir

const outsideStudy = (path: string, core: Core): LoadpathError => {
  const folder = agentFolder(core)
  const relativeGoesThere = folder === studyDir(core)
  return loadpathError(
    "PathOutsideStudy",
    `${path} is outside the study folder ${folder}, so an agent may not write it.`,
    `Save inside ${folder}${relativeGoesThere ? ' (a relative path such as "out/report.html" goes there)' : ""}, or ask the user to allow the folder.`,
    { path, studyDir: folder },
  )
}

/** The absolute path of a file a command writes, refused for an agent outside its folders. */
export const resolveWrite = (
  core: Core,
  path: string,
  author: Author,
): Result.Result<string, LoadpathError> => {
  const absolute = resolveRead(core, path)
  if (author.kind === "human") return Result.succeed(absolute)
  const roots = [agentFolder(core), core.config.workDir, ...core.config.allowedRoots]
  return roots.some((root) => inside(core, core.platform.path.resolve(root), absolute))
    ? Result.succeed(absolute)
    : Result.fail(outsideStudy(absolute, core))
}
