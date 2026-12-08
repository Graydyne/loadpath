import type { UnsavedGuard } from "../unsaved.ts"

/*
 * What holds a restart to update back: the same things that hold a quit back. A run or sweep in
 * any tab refuses it outright (quitting would cancel the run; a restart the person asked for
 * should not), and unsaved changes are asked about tab by tab, exactly as quitting asks.
 */

/** Null when the restart may go ahead; otherwise why not, in a sentence for the update line. */
export const holdRestart = async (options: {
  /** The study of a tab that is solving now, by its title; null when none is. */
  readonly running: () => string | null
  readonly unsaved: UnsavedGuard
}): Promise<string | null> => {
  const running = options.running()
  if (running !== null)
    return `${running} is running. Restart when it finishes; the update also installs when you quit.`
  return (await options.unsaved.confirm())
    ? null
    : "Restart cancelled. The update installs when you quit."
}
