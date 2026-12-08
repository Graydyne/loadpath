import { stat } from "node:fs/promises"
import { Effect } from "effect"

/**
 * What a probe of the ccx at `path` is cached by: the path, its size and its modification time, so
 * a binary replaced in place (an update, a rebuild) is asked again. Null when there is no file.
 */
export const binaryKey = (path: string): Effect.Effect<string | null> =>
  Effect.promise(() =>
    stat(path).then(
      (info) => `${path}\0${info.size}\0${info.mtimeMs}`,
      () => null,
    ),
  )
