/**
 * One scene load (the part, or the result contour): what the snapshot asks for, whether its blob
 * is on its way or failed. Each load has its own, so one failing never hides or clears the other.
 * Replies for a key the load no longer wants change nothing.
 */
export type SceneLoad =
  /** Nothing to load: the loaded scene is the one the snapshot names, or it names none. */
  | { readonly state: "idle" }
  | { readonly state: "loading"; readonly key: string; readonly abort: AbortController }
  | { readonly state: "failed"; readonly key: string; readonly error: string }

export const NO_LOAD: SceneLoad = { state: "idle" }

export type SceneLoadEvent =
  /** A snapshot names `key` (null: no scene); `loaded` is the key of the scene already drawn. */
  | { readonly type: "want"; readonly key: string | null; readonly loaded: string | null }
  | { readonly type: "loaded"; readonly key: string }
  | { readonly type: "failed"; readonly key: string; readonly error: string }

export function reduceSceneLoad(load: SceneLoad, e: SceneLoadEvent): SceneLoad {
  switch (e.type) {
    case "want":
      if (e.key === null || e.key === e.loaded) return NO_LOAD
      // Already loading it, or it already failed: don't start again.
      return load.state !== "idle" && load.key === e.key
        ? load
        : { state: "loading", key: e.key, abort: new AbortController() }
    case "loaded":
      return load.state === "loading" && load.key === e.key ? NO_LOAD : load
    case "failed":
      return load.state === "loading" && load.key === e.key
        ? { state: "failed", key: e.key, error: e.error }
        : load
  }
}

/** Why the scene `key` could not load, or null. */
export const loadError = (load: SceneLoad, key: string | null): string | null =>
  load.state === "failed" && load.key === key ? load.error : null
