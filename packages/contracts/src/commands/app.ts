import { Schema } from "effect"

/*
 * The desktop app itself, answered by the app that holds the tabs (session-core workspace with an
 * AppHost); a study session and `loadpath serve` refuse it with NoUpdates.
 */

export const AppUpdateSchema = Schema.Struct({
  cmd: Schema.Literal("app.update"),
  restart: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true asks the user to restart to install a downloaded update; they choose when. Default false: just the state.",
    }),
  ),
})

export const APP_COMMANDS = [AppUpdateSchema] as const

export type AppUpdate = typeof AppUpdateSchema.Type
