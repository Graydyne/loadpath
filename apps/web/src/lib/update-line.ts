import type { UpdateView } from "@loadpath/contracts"

/*
 * The one line the app shows about its own update, in words. Nothing shows while it checks,
 * downloads or fails (those stay quiet); only a downloaded update, an agent asking to restart for
 * it, and the restart itself have a line.
 */

export interface UpdateLineView {
  /** Changes when there is something new to say: a dismissed line stays dismissed until then. */
  readonly key: string
  readonly text: string
  /** Restart offered (with a way to put it off), or nothing to press while it restarts. */
  readonly offer: { readonly later: "Later" | "Not now" } | null
}

/** The line for `view`; `refusal` is why the last Restart did not go ahead, if it did not. */
export const updateLine = (
  view: UpdateView | null,
  refusal: string | null,
): UpdateLineView | null => {
  const update = view?.update
  if (update === undefined) return null
  if (update.state === "restarting")
    return {
      key: `restarting ${update.version}`,
      text: `Restarting to install Loadpath ${update.version}.`,
      offer: null,
    }
  if (update.state !== "ready") return null
  const key = `ready ${update.version} ${update.asked?.at ?? ""}`
  if (refusal !== null) return { key, text: refusal, offer: { later: "Later" } }
  return update.asked === null
    ? {
        key,
        text: `Update ready: Loadpath ${update.version}. Restart to update.`,
        offer: { later: "Later" },
      }
    : {
        key,
        text: `${update.asked.by} asks to restart Loadpath to update to ${update.version}.`,
        offer: { later: "Not now" },
      }
}
