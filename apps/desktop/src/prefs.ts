import { readFile, rename, writeFile } from "node:fs/promises"
import { ThemeSchema } from "@loadpath/contracts/desktop"
import { Option, Schema } from "effect"

/** Preferences kept in `<userData>/preferences.json`. */
export type Theme = typeof ThemeSchema.Type

const PrefsSchema = Schema.Struct({
  /** The UI theme, so the window's first paint matches it (no white flash). */
  theme: ThemeSchema,
})
export type Prefs = typeof PrefsSchema.Type

export const DEFAULT_PREFS: Prefs = { theme: "dark" }

/**
 * Each preference decodes on its own, and anything invalid reads as that preference's default.
 * Keys this version does not know are dropped, so an old file's `agentAccess: false` (the removed
 * "Let AI agents connect" switch) never comes back; the next write leaves it out.
 */
export const decodePrefs = (raw: unknown): Prefs => {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
  const field = <A>(schema: Schema.Codec<A>, key: keyof Prefs, fallback: A): A =>
    Option.getOrElse(Schema.decodeUnknownOption(schema)(r[key]), () => fallback)
  return {
    theme: field(ThemeSchema, "theme", DEFAULT_PREFS.theme),
  }
}

export const readPrefs = async (file: string): Promise<Prefs> => {
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch {
    return DEFAULT_PREFS
  }
  try {
    return decodePrefs(JSON.parse(text))
  } catch {
    return DEFAULT_PREFS
  }
}

/** Write through a temp file and rename, so a crash never leaves half a file behind. */
export const writePrefs = async (file: string, prefs: Prefs): Promise<void> => {
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(prefs, null, 2)}\n`, "utf8")
  await rename(tmp, file)
}
