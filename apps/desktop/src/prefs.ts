import { readFile, rename, writeFile } from "node:fs/promises"
import { ThemeSchema } from "@loadpath/contracts/desktop"
import { Option, Schema } from "effect"

/** Preferences kept in `<userData>/preferences.json`. */
export type Theme = typeof ThemeSchema.Type

const PrefsSchema = Schema.Struct({
  /** "Let AI agents connect": serve the session on 127.0.0.1:7878, gated by a per-launch token. */
  agentAccess: Schema.Boolean,
  /** The UI theme, so the window's first paint matches it (no white flash). */
  theme: ThemeSchema,
})
export type Prefs = typeof PrefsSchema.Type

export const DEFAULT_PREFS: Prefs = { agentAccess: false, theme: "dark" }

/**
 * Each preference decodes on its own: a file from an older version (no theme) keeps its agent
 * access, and anything invalid reads as that preference's default (agent access off).
 */
export const decodePrefs = (raw: unknown): Prefs => {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
  const field = <A>(schema: Schema.Codec<A>, key: keyof Prefs, fallback: A): A =>
    Option.getOrElse(Schema.decodeUnknownOption(schema)(r[key]), () => fallback)
  return {
    agentAccess: field(Schema.Boolean, "agentAccess", DEFAULT_PREFS.agentAccess),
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
