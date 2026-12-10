import { readFile, rename, writeFile } from "node:fs/promises"
import { isAbsolute } from "node:path"
import { ReleaseVersionSchema } from "@loadpath/contracts"
import { ThemeSchema } from "@loadpath/contracts/desktop"
import { Option, Schema } from "effect"

/** Preferences kept in `<userData>/preferences.json`. */
export type Theme = typeof ThemeSchema.Type

const AbsolutePath = Schema.String.check(Schema.makeFilter((p: string) => isAbsolute(p)))

const PrefsSchema = Schema.Struct({
  /** The UI theme, so the window's first paint matches it (no white flash). */
  theme: ThemeSchema,
  /** Where projects are kept, chosen in File › Projects Folder; null: the launch's default. */
  projectsFolder: Schema.NullOr(
    Schema.String.check(Schema.makeFilter((p: string) => isAbsolute(p))),
  ),
  /** The update the person chose Skip this version for; null: none. A newer one is offered. */
  skippedUpdate: Schema.NullOr(ReleaseVersionSchema),
  /** The company standards file chosen in Settings; null: found next to each study. */
  standardsFile: Schema.NullOr(
    Schema.String.check(Schema.makeFilter((p: string) => isAbsolute(p))),
  ),
  /**
   * The only folders agents may read in and write in (null: no limit), for a company to set in
   * preferences.json. LOADPATH_AGENT_READ and LOADPATH_AGENT_WRITE at launch win over them.
   */
  agentFolders: Schema.Struct({
    read: Schema.NullOr(Schema.Array(AbsolutePath)),
    write: Schema.NullOr(Schema.Array(AbsolutePath)),
  }),
})
export type Prefs = typeof PrefsSchema.Type

export const DEFAULT_PREFS: Prefs = {
  theme: "dark",
  projectsFolder: null,
  skippedUpdate: null,
  standardsFile: null,
  agentFolders: { read: null, write: null },
}

/**
 * Each preference decodes on its own, and anything invalid reads as that preference's default.
 * Keys this version does not know are dropped, so an old file's `agentAccess: false` (the removed
 * "Let AI agents connect" switch) never comes back; the next write leaves it out.
 */
export const decodePrefs = (raw: unknown): Prefs => {
  const field = <A>(schema: Schema.Codec<A>, key: keyof Prefs, fallback: A): A => {
    const value: unknown =
      typeof raw === "object" && raw !== null ? Reflect.get(raw, key) : undefined
    return Option.getOrElse(Schema.decodeUnknownOption(schema)(value), () => fallback)
  }
  return {
    theme: field(ThemeSchema, "theme", DEFAULT_PREFS.theme),
    projectsFolder: field(
      PrefsSchema.fields.projectsFolder,
      "projectsFolder",
      DEFAULT_PREFS.projectsFolder,
    ),
    skippedUpdate: field(
      PrefsSchema.fields.skippedUpdate,
      "skippedUpdate",
      DEFAULT_PREFS.skippedUpdate,
    ),
    standardsFile: field(
      PrefsSchema.fields.standardsFile,
      "standardsFile",
      DEFAULT_PREFS.standardsFile,
    ),
    agentFolders: field(
      PrefsSchema.fields.agentFolders,
      "agentFolders",
      DEFAULT_PREFS.agentFolders,
    ),
  }
}

/** The projects folder of this launch: the person's choice, unless the launch fixes one. */
export const projectsFolderOf = (
  launch: { readonly workDir: string; readonly projectsFixed: boolean },
  prefs: Prefs,
): string => (launch.projectsFixed ? launch.workDir : (prefs.projectsFolder ?? launch.workDir))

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
