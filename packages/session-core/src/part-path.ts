/*
 * How a study file names its part: relative to the file, with "/" between folders on every OS, so
 * a study saved on Windows opens on macOS and Linux and back (a backslash is part of a file name
 * there). Absolute only when no relative path reaches it (another Windows drive).
 */

/** The path functions these need: Effect's Path and node:path's posix and win32 all fit. */
export interface PathOps {
  readonly sep: string
  readonly dirname: (path: string) => string
  readonly relative: (from: string, to: string) => string
  readonly isAbsolute: (path: string) => boolean
  readonly resolve: (...segments: string[]) => string
}

/** The name the study file at `file` gives the part at `part`. */
export const partPathForFile = (paths: PathOps, file: string, part: string): string => {
  const rel = paths.relative(paths.dirname(file), part)
  if (rel === "" || paths.isAbsolute(rel)) return rel === "" ? part : rel
  return rel.split(paths.sep).join("/")
}

/** The part a study file names, on this OS; a name written on Windows may hold backslashes. */
export const partPathFromFile = (paths: PathOps, file: string, stored: string): string =>
  paths.resolve(paths.dirname(file), paths.sep === "/" ? stored.replaceAll("\\", "/") : stored)
