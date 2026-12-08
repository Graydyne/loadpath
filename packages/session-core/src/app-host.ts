import {
  type Author,
  type LoadpathError,
  type UpdateView,
  commandText,
  loadpathError,
} from "@loadpath/contracts"
import type { Result } from "effect"

/*
 * What the desktop app lends the workspace so app.update can answer: its update as it is now, and
 * a restart to install it. A host without one (a study session, `loadpath serve`) refuses
 * app.update with NoUpdate.
 */

export interface AppHost {
  readonly update: () => UpdateView
  /**
   * A restart to install the downloaded update, asked for by `author`. An agent's only asks the
   * person, who chooses when; the reply is the update as it is after asking.
   */
  readonly restartToUpdate: (author: Author) => Promise<Result.Result<UpdateView, LoadpathError>>
}

export const noUpdates = (): LoadpathError =>
  loadpathError(
    "NoUpdate",
    "Only the Loadpath desktop app updates itself; this server is not the app.",
    `Nothing to do here. In the app, ${commandText({ cmd: "app.update" })} shows its update.`,
  )
