import {
  type LoadpathError,
  type ProjectMade,
  type ProjectView,
  type ProjectsView,
  STUDY_SUFFIX,
  loadpathError,
  projectNameOf,
} from "@loadpath/contracts"
import { parseStudy, serializeStudy } from "@loadpath/study"
import { Effect, type FileSystem, type Path, Result, Schema } from "effect"
import { keptDocumentOf } from "../kept-results.ts"
import { setupKey } from "../last-run.ts"
import type { Outcome } from "../state.ts"
import { checkedName, freeName, studyFileName } from "./names.ts"
import { studyFilesOf } from "./siblings.ts"
import { projectVerdict } from "./verdict.ts"

/*
 * The projects library: every study file in the projects folder, plus the studies opened from
 * elsewhere (kept where they are). The study files are the truth. Beside them, in `.loadpath/`:
 *
 * - `index.json`: what each study's row says, keyed by its file's size and change time and its
 *   results' change time, so 200 projects list without reading 200 studies. Deleting it costs one
 *   slower listing: it is rebuilt from the files.
 * - `elsewhere.json`: the studies opened from other folders. This one is a list the person made
 *   by opening files, so it is kept apart from the cache.
 * - `thumbs/`: pictures of each part (thumbnails.ts), named by what they show.
 */

export interface LibraryConfig {
  readonly files: FileSystem.FileSystem
  readonly path: Path.Path
  /** The projects folder (the host's study folder). */
  readonly folder: string
  /** Move a file or folder to the system's Trash; never deletes it outright. */
  readonly trash: (target: string) => Promise<Outcome<void>>
}

/** What a list row needs to know about a study, kept in the index. */
interface Entry {
  readonly size: number
  readonly mtimeMs: number
  readonly resultsMtimeMs: number | null
  readonly view: ProjectView
  /** The part's file, absolute, as the study names it; null without a part. */
  readonly part: string | null
  /** What the picture of it must show; it changes with the setup and the run. */
  readonly stamp: string
}

const EntrySchema = Schema.Struct({
  size: Schema.Finite,
  mtimeMs: Schema.Finite,
  resultsMtimeMs: Schema.NullOr(Schema.Finite),
  view: Schema.Unknown,
  part: Schema.NullOr(Schema.String),
  stamp: Schema.String,
})
const IndexSchema = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Record(Schema.String, EntrySchema),
  /** The newest picture made of each study, by its path: shown until a newer one is made. */
  thumbs: Schema.Record(Schema.String, Schema.String),
})
const ElsewhereSchema = Schema.Struct({
  version: Schema.Literal(1),
  paths: Schema.Array(Schema.String),
})

export interface Library {
  readonly folder: () => string
  /** The studies listed last whose picture is missing or out of date. */
  readonly wanted: () => Promise<readonly string[]>
  /** Every project, newest first; with `query`, those whose name has every word of it. */
  readonly list: (query?: string) => Promise<ProjectsView>
  /** A study opened from outside the projects folder joins the list where it is. */
  readonly remember: (study: string) => Promise<void>
  /** Where `name` would be saved beside `study`, or why it cannot be. */
  readonly renameTarget: (study: string, name: string) => Promise<Outcome<string>>
  /** Move a study's files (results, notes, last run) from one study path to another. */
  readonly move: (from: string, to: string) => Promise<Outcome<void>>
  /** Copy a study and its kept results into the projects folder under a free name. */
  readonly duplicate: (study: string, name?: string) => Promise<Outcome<ProjectMade>>
  /** Move a study's files, and its part when no other study uses it, to the Trash. */
  readonly trash: (study: string) => Promise<Outcome<void>>
  /** What a picture of the study must show now, and the newest picture made of it. */
  readonly pictureOf: (
    study: string,
  ) => Promise<{ readonly stamp: string; readonly thumb: string | null } | null>
  /** A picture was made of `study` showing `stamp`, as these PNGs by theme. */
  readonly storePicture: (
    study: string,
    stamp: string,
    images: { readonly dark: Uint8Array; readonly light: Uint8Array },
  ) => Promise<void>
  /** A picture's bytes by its file name ("<key>-dark.png"), or null. */
  readonly picture: (file: string) => Promise<Uint8Array | null>
}

/** cyrb53, as last-run.ts keys a setup: short, stable names for pictures. */
const hash = (text: string): string => {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

const notFound = (study: string): LoadpathError =>
  loadpathError(
    "FileNotFound",
    `There is no project at ${study}.`,
    "List the projects with project.list and use a path it names.",
  )

const reasonOf = (error: unknown): string =>
  error instanceof Error
    ? error.message
    : typeof error === "object" && error !== null && "message" in error
      ? String(error.message)
      : String(error)

/** A name in any script or case matches its own words: "Kühl" finds "kühlkörper". */
const fold = (text: string): string => text.normalize("NFKC").toLocaleLowerCase()

export const matchesQuery = (name: string, query: string): boolean => {
  const words = fold(query)
    .split(/\s+/)
    .filter((w) => w !== "")
  const folded = fold(name)
  return words.every((w) => folded.includes(w))
}

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<Result.Result<A, unknown>> =>
  Effect.runPromise(Effect.result(effect))

/** When a row last changed, for sorting: missing ones have none, so they go last. */
const sortTime = (v: ProjectView): number => (v.state === "missing" ? 0 : Date.parse(v.changedAt))

export const makeLibrary = (config: LibraryConfig): Library => {
  const { files, path } = config
  const folder = path.resolve(config.folder)
  const metaDir = () => path.join(folder, ".loadpath")
  const indexFile = () => path.join(metaDir(), "index.json")
  const elsewhereFile = () => path.join(metaDir(), "elsewhere.json")
  const thumbsDir = () => path.join(metaDir(), "thumbs")

  const readText = async (file: string): Promise<string | null> => {
    const read = await run(files.readFileString(file, "utf8"))
    return Result.isSuccess(read) ? read.success : null
  }
  const writeJson = async (file: string, value: unknown) => {
    const temporary = `${file}.${Math.random().toString(36).slice(2)}.tmp`
    await run(
      files
        .makeDirectory(path.dirname(file), { recursive: true })
        .pipe(
          Effect.andThen(files.writeFileString(temporary, `${JSON.stringify(value)}\n`)),
          Effect.andThen(files.rename(temporary, file)),
        ),
    )
  }
  const statOf = async (file: string) => {
    const info = await run(files.stat(file))
    if (Result.isFailure(info)) return null
    const mtime = info.success.mtime
    return {
      size: Number(info.success.size),
      mtimeMs: mtime._tag === "Some" ? mtime.value.getTime() : 0,
      isDirectory: info.success.type === "Directory",
    }
  }
  const exists = async (file: string) => (await statOf(file)) !== null

  // The index, read once and written after a listing that changed it.
  let index: typeof IndexSchema.Type | null = null
  let indexFolder = ""
  const loadIndex = async () => {
    if (index !== null && indexFolder === folder) return index
    const text = await readText(indexFile())
    const decoded =
      text === null
        ? null
        : Result.getOrNull(
            Result.try(() => Schema.decodeUnknownSync(IndexSchema)(JSON.parse(text) as unknown)),
          )
    index = decoded ?? { version: 1, entries: {}, thumbs: {} }
    indexFolder = folder
    return index
  }

  const loadElsewhere = async (): Promise<readonly string[]> => {
    const text = await readText(elsewhereFile())
    if (text === null) return []
    const decoded = Result.try(() =>
      Schema.decodeUnknownSync(ElsewhereSchema)(JSON.parse(text) as unknown),
    )
    return Result.isSuccess(decoded) ? decoded.success.paths : []
  }

  const inFolder = (study: string) => path.dirname(study) === folder

  /** The row for one study, from the index when nothing it was read from has changed. */
  const entryOf = async (study: string, cached: Entry | undefined): Promise<Entry | null> => {
    const where = inFolder(study) ? "library" : "elsewhere"
    const name = projectNameOf(study)
    const stat = await statOf(study)
    if (stat === null) return null
    const results = await statOf(keptDocumentOf(study))
    const resultsMtimeMs = results?.mtimeMs ?? null
    if (
      cached !== undefined &&
      cached.size === stat.size &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.resultsMtimeMs === resultsMtimeMs &&
      cached.view.path === study
    )
      return cached
    const changedAt = new Date(stat.mtimeMs).toISOString()
    const text = await readText(study)
    const parsed = text === null ? null : parseStudy(text, path.basename(study))
    if (parsed === null || Result.isFailure(parsed)) {
      const reason =
        parsed === null
          ? "it could not be read"
          : parsed.failure.message.length > 160
            ? "it is not a Loadpath study file"
            : parsed.failure.message
      return {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        resultsMtimeMs,
        view: { state: "damaged", path: study, name, where, changedAt, reason },
        part: null,
        stamp: "",
      }
    }
    const studyValue = parsed.success
    const resultsText = results === null ? null : await readText(keptDocumentOf(study))
    const verdict = projectVerdict(studyValue, resultsText)
    const part =
      studyValue.geometry.status === "none"
        ? null
        : path.resolve(path.dirname(study), studyValue.geometry.source.path)
    const stamp = hash(
      `${setupKey(studyValue)}|${verdict.state === "current" ? verdict.finishedAt : "setup"}`,
    )
    return {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      resultsMtimeMs,
      view: { state: "ok", path: study, name, where, changedAt, verdict, thumbnail: null },
      part,
      stamp,
    }
  }

  /** Every study path in the library: the folder's study files, then the ones from elsewhere. */
  const studyPaths = async (): Promise<{
    readonly own: string[]
    readonly away: readonly string[]
  }> => {
    const names = await run(files.readDirectory(folder))
    const own = (Result.isSuccess(names) ? names.success : [])
      .filter((n) => n.toLowerCase().endsWith(STUDY_SUFFIX) && !n.startsWith("."))
      .map((n) => path.join(folder, n))
    const away = (await loadElsewhere()).filter((p) => !inFolder(p))
    return { own, away }
  }

  /** Read every row (from the index where it is current) and write the index if it changed. */
  const scan = async (): Promise<{ entries: Map<string, Entry>; missing: string[] }> => {
    const idx = await loadIndex()
    const { own, away } = await studyPaths()
    const all = [...own, ...away]
    const entries = new Map<string, Entry>()
    const missing: string[] = []
    let dirty = Object.keys(idx.entries).length !== all.length
    // A few at a time: 200 studies stat in a few milliseconds; reads only for changed ones.
    for (let i = 0; i < all.length; i += 16) {
      const batch = all.slice(i, i + 16)
      const rows = await Promise.all(
        batch.map((p) => entryOf(p, idx.entries[p] as Entry | undefined)),
      )
      batch.forEach((p, j) => {
        const row = rows[j]
        if (row === null || row === undefined) {
          missing.push(p)
          return
        }
        if (row !== idx.entries[p]) dirty = true
        entries.set(p, row)
      })
    }
    if (dirty) {
      index = { ...idx, entries: Object.fromEntries(entries) }
      await writeJson(indexFile(), index)
    }
    return { entries, missing }
  }

  const list = async (query?: string): Promise<ProjectsView> => {
    const { entries, missing } = await scan()
    const thumbs = (await loadIndex()).thumbs
    const rows: ProjectView[] = [...entries.values()]
      .map((e) =>
        e.view.state === "ok" ? { ...e.view, thumbnail: thumbs[e.view.path] ?? null } : e.view,
      )
      .toSorted((a, b) => sortTime(b) - sortTime(a))
    const gone: ProjectView[] = missing.map((p) => ({
      state: "missing",
      path: p,
      name: projectNameOf(p),
      where: inFolder(p) ? "library" : "elsewhere",
    }))
    const projects = [...rows, ...gone].filter(
      (p) => query === undefined || matchesQuery(p.name, query),
    )
    return { folder, projects }
  }

  const remember = async (study: string) => {
    if (inFolder(study)) return
    const known = await loadElsewhere()
    if (known.includes(study)) return
    await writeJson(elsewhereFile(), { version: 1, paths: [...known, study] })
  }

  const forget = async (study: string) => {
    const known = await loadElsewhere()
    if (!known.includes(study)) return
    await writeJson(elsewhereFile(), { version: 1, paths: known.filter((p) => p !== study) })
  }

  const renameTarget = async (study: string, name: string): Promise<Outcome<string>> => {
    const checked = checkedName(name)
    if (Result.isFailure(checked)) return checked
    if (!(await exists(study))) return Result.fail(notFound(study))
    const target = path.join(path.dirname(study), studyFileName(checked.success))
    // A change of case only is the same file on a case-insensitive disk: allowed.
    if (target !== study && target.toLowerCase() !== study.toLowerCase() && (await exists(target)))
      return Result.fail(
        loadpathError(
          "InvalidCommand",
          `There is already a project called ${checked.success} in ${path.dirname(study)}.`,
          "Choose another name.",
          { path: ["name"] },
        ),
      )
    return Result.succeed(target)
  }

  const move = async (from: string, to: string): Promise<Outcome<void>> => {
    const pairs = studyFilesOf(from).map((f, i) => [f, studyFilesOf(to)[i] ?? f] as const)
    const done: (readonly [string, string])[] = []
    for (const [a, b] of pairs) {
      if (!(await exists(a))) continue
      const moved = await run(files.rename(a, b))
      if (Result.isFailure(moved)) {
        // Put back what moved, so a project is never left half renamed.
        for (const [x, y] of done.toReversed()) await run(files.rename(y, x))
        return Result.fail(
          loadpathError(
            "WriteFailed",
            `Could not rename ${path.basename(from)}: ${reasonOf(moved.failure)}.`,
            "Check that the folder can be written to, then try again.",
          ),
        )
      }
      done.push([a, b])
    }
    if (!inFolder(from)) {
      await forget(from)
      await remember(to)
    }
    const idx = await loadIndex()
    const thumb = idx.thumbs[from]
    if (thumb !== undefined) {
      const { [from]: _gone, ...rest } = idx.thumbs
      index = { ...idx, thumbs: { ...rest, [to]: thumb } }
      await writeJson(indexFile(), index)
    }
    return Result.succeed(undefined)
  }

  const copyTree = (from: string, to: string) => run(files.copy(from, to, { overwrite: false }))

  const duplicate = async (study: string, name?: string): Promise<Outcome<ProjectMade>> => {
    const text = await readText(study)
    if (text === null) return Result.fail(notFound(study))
    const parsed = parseStudy(text, path.basename(study))
    if (Result.isFailure(parsed)) return Result.fail(parsed.failure)
    const base = name === undefined ? `${projectNameOf(study)} copy` : name
    const checked = checkedName(base)
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    const chosen =
      name === undefined
        ? await freeName(checked.success, (n) => exists(path.join(folder, studyFileName(n))))
        : checked.success
    const target = path.join(folder, studyFileName(chosen))
    if (await exists(target))
      return Result.fail(
        loadpathError(
          "InvalidCommand",
          `There is already a project called ${chosen}.`,
          "Choose another name.",
          {
            path: ["name"],
          },
        ),
      )
    // The copy names the same part, from where the copy is.
    const source = parsed.success
    const copy =
      source.geometry.status === "none"
        ? source
        : {
            ...source,
            geometry: {
              ...source.geometry,
              source: {
                ...source.geometry.source,
                path:
                  path.relative(
                    folder,
                    path.resolve(path.dirname(study), source.geometry.source.path),
                  ) || source.geometry.source.path,
              },
            },
          }
    const [, ...beside] = studyFilesOf(study)
    const [, ...besideTarget] = studyFilesOf(target)
    for (const [i, file] of beside.entries()) {
      const to = besideTarget[i]
      if (to === undefined || !(await exists(file))) continue
      const copied = await copyTree(file, to)
      if (Result.isFailure(copied))
        return Result.fail(
          loadpathError(
            "WriteFailed",
            `Could not copy ${path.basename(file)}: ${reasonOf(copied.failure)}.`,
            "Check that the projects folder can be written to, then try again.",
          ),
        )
    }
    // The study file goes last: a copy shows up in the list only once it is whole.
    const temporary = `${target}.${Math.random().toString(36).slice(2)}.tmp`
    const written = await run(
      files
        .writeFileString(temporary, serializeStudy(copy))
        .pipe(Effect.andThen(files.rename(temporary, target))),
    )
    if (Result.isFailure(written))
      return Result.fail(
        loadpathError(
          "WriteFailed",
          `Could not write ${target}: ${reasonOf(written.failure)}.`,
          "Check that the projects folder can be written to, then try again.",
        ),
      )
    return Result.succeed({ path: target, name: chosen })
  }

  const trash = async (study: string): Promise<Outcome<void>> => {
    if (!(await exists(study))) {
      // Opened from elsewhere and since gone: only the list forgets it.
      await forget(study)
      return Result.succeed(undefined)
    }
    const { entries } = await scan()
    const part = entries.get(study)?.part ?? null
    // The part goes too when it sits in the projects folder and no other project names it.
    const shared =
      part === null ||
      path.dirname(part) !== folder ||
      [...entries.entries()].some(([p, e]) => p !== study && e.part === part)
    const targets = [...studyFilesOf(study), ...(shared ? [] : [part])]
    for (const target of targets) {
      if (!(await exists(target))) continue
      const trashed = await config.trash(target)
      if (Result.isFailure(trashed)) return trashed
    }
    await forget(study)
    return Result.succeed(undefined)
  }

  const pictureOf = async (study: string) => {
    const idx = await loadIndex()
    const entry = await entryOf(study, idx.entries[study] as Entry | undefined)
    if (entry === null || entry.view.state !== "ok" || entry.part === null) return null
    return { stamp: entry.stamp, thumb: idx.thumbs[study] ?? null }
  }

  const wanted = async (): Promise<readonly string[]> => {
    const idx = await loadIndex()
    return Object.entries(idx.entries).flatMap(([study, e]) =>
      (e.view as ProjectView).state === "ok" &&
      e.part !== null &&
      idx.thumbs[study]?.endsWith(`-${e.stamp}`) !== true
        ? [study]
        : [],
    )
  }

  const storePicture = async (
    study: string,
    stamp: string,
    images: { readonly dark: Uint8Array; readonly light: Uint8Array },
  ) => {
    const key = `${hash(study)}-${stamp}`
    const dir = thumbsDir()
    await run(files.makeDirectory(dir, { recursive: true }))
    await run(files.writeFile(path.join(dir, `${key}-dark.png`), images.dark))
    await run(files.writeFile(path.join(dir, `${key}-light.png`), images.light))
    const idx = await loadIndex()
    const previous = idx.thumbs[study]
    index = { ...idx, thumbs: { ...idx.thumbs, [study]: key } }
    await writeJson(indexFile(), index)
    if (previous !== undefined && previous !== key)
      for (const theme of ["dark", "light"])
        await run(files.remove(path.join(dir, `${previous}-${theme}.png`), { force: true }))
  }

  const picture = async (file: string) => {
    if (!/^[0-9a-f]+-[0-9a-f]+-(dark|light)\.png$/.test(file)) return null
    const read = await run(files.readFile(path.join(thumbsDir(), file)))
    return Result.isSuccess(read) ? read.success : null
  }

  return {
    folder: () => folder,
    wanted,
    list,
    remember,
    renameTarget,
    move,
    duplicate,
    trash,
    pictureOf,
    storePicture,
    picture,
  }
}
