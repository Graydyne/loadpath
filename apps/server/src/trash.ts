import { mkdir, rename, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, extname, join } from "node:path"
import { type LoadpathError, loadpathError } from "@loadpath/contracts"
import { type Os, currentOs } from "@loadpath/tools"
import { Result } from "effect"

/*
 * Moving a project's files to the Trash, never deleting them: the desktop app uses Electron's
 * shell.trashItem (Finder's Put Back works); `loadpath serve` moves them into the user's Trash
 * folder itself (~/.Trash on macOS, the freedesktop.org Trash on Linux). Anywhere else, or across
 * disks, it refuses rather than delete.
 */

export type Trash = (target: string) => Promise<Result.Result<void, LoadpathError>>

const failed = (target: string, why: string): LoadpathError =>
  loadpathError(
    "WriteFailed",
    `Could not move ${basename(target)} to the Trash: ${why}.`,
    "Move it to the Trash in Finder or your file manager; nothing was deleted.",
  )

const free = async (folder: string, name: string): Promise<string> => {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} ${n}${ext}`
    const taken = await stat(join(folder, candidate)).then(
      () => true,
      () => false,
    )
    if (!taken) return candidate
  }
}

const reason = (error: unknown): string =>
  (error as NodeJS.ErrnoException).code === "EXDEV"
    ? "it is on another disk than the Trash"
    : error instanceof Error
      ? error.message
      : String(error)

/** Moves into `folder` under a free name: the macOS Trash, or a test's folder. */
export const folderTrash =
  (folder: string): Trash =>
  async (target) => {
    try {
      await mkdir(folder, { recursive: true })
      await rename(target, join(folder, await free(folder, basename(target))))
      return Result.succeed(undefined)
    } catch (error) {
      return Result.fail(failed(target, reason(error)))
    }
  }

/** The freedesktop.org Trash: the file in files/, a .trashinfo beside it in info/. */
const xdgTrash =
  (root: string): Trash =>
  async (target) => {
    try {
      const files = join(root, "files")
      const info = join(root, "info")
      await mkdir(files, { recursive: true })
      await mkdir(info, { recursive: true })
      const name = await free(files, basename(target))
      const when = new Date().toISOString().slice(0, 19)
      await writeFile(
        join(info, `${name}.trashinfo`),
        `[Trash Info]\nPath=${encodeURI(target)}\nDeletionDate=${when}\n`,
      )
      await rename(target, join(files, name))
      return Result.succeed(undefined)
    } catch (error) {
      return Result.fail(failed(target, reason(error)))
    }
  }

/** This machine's Trash, or one that always refuses where there is none to move into. */
export const systemTrash = (os: Os = currentOs()): Trash => {
  if (os.name === "darwin") return folderTrash(join(homedir(), ".Trash"))
  if (os.name === "linux")
    return xdgTrash(
      join(process.env["XDG_DATA_HOME"] ?? join(homedir(), ".local", "share"), "Trash"),
    )
  return async (target) => Result.fail(failed(target, "this system has no Trash Loadpath can use"))
}
