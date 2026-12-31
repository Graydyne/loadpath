import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type {
  Author,
  CommandInput,
  CommandName,
  ProjectView,
  ProjectsView,
} from "@loadpath/contracts"
import { tabsInOrder } from "@loadpath/contracts"
import { Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { type Closable, type Workspace, folderTrash } from "../src/index.ts"
import { answer, claude, example, maya, tempDir, testWorkspace } from "./helpers.ts"

/*
 * The projects library through the workspace, as the lobby and an agent use it: every study has
 * a home in the projects folder and is saved after every change; the list is read from the study
 * files (its index rebuilds from them); rename keeps the file's history; delete goes to the Trash.
 */

interface Library {
  readonly folder: string
  readonly trash: string
  readonly workspace: Closable<Workspace>
}

const library = (): Library => {
  const folder = tempDir("loadpath-projects-")
  const trash = tempDir("loadpath-trash-")
  const workspace = testWorkspace({ workDir: folder, projects: { trash: folderTrash(trash) } })
  return { folder, trash, workspace }
}

const run = <K extends CommandName>(
  lib: Library,
  command: CommandInput<K>,
  author: Author = maya,
) => answer(lib.workspace, command, author)

const refusal = async (lib: Library, command: unknown, author: unknown = maya) => {
  const reply = await lib.workspace.execute(command, author)
  if (reply.ok) throw new Error(`${JSON.stringify(command)} was not refused`)
  return reply.error
}

const list = (lib: Library, query?: string): Promise<ProjectsView> =>
  run(lib, { cmd: "project.list", ...(query === undefined ? {} : { query }) })

const one = (view: ProjectsView, name: string): ProjectView => {
  const found = view.projects.find((p) => p.name === name)
  if (found === undefined)
    throw new Error(`no project ${name} in ${view.projects.map((p) => p.name).join(", ")}`)
  return found
}

/** A STEP file somewhere outside the projects folder, as a download is. */
const downloaded = (name: string, part = "l-bracket"): string => {
  const dir = tempDir("loadpath-downloads-")
  const file = join(dir, `${name}.step`)
  copyFileSync(example(part), file)
  return file
}

/** The bracket ready to solve: material, a support, a load and a coarse mesh. */
const setUp = (lib: Library) =>
  run(lib, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "mesh.set", size: "coarse" },
      { cmd: "study.set", targetSafetyFactor: 2 },
    ],
  })

const readStudy = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      materials: Schema.Struct({ default: Schema.Unknown }),
      history: Schema.Array(Schema.Unknown),
      geometry: Schema.Struct({ path: Schema.String }),
    }),
  ),
)
const study = (path: string) => readStudy(readFileSync(path, "utf8"))

describe("projects", () => {
  it("give a part a home in the projects folder, copied in, and save every change before the reply", async () => {
    const lib = library()
    const step = downloaded("bracket_rev-B")
    const made = await run(lib, { cmd: "project.create", step })
    expect(made).toEqual({
      name: "bracket_rev-B",
      path: join(lib.folder, "bracket_rev-B.loadpath.json"),
    })
    // The part is the project's own copy: the download can go.
    expect(existsSync(join(lib.folder, "bracket_rev-B.step"))).toBe(true)
    rmSync(step)
    expect(study(made.path).geometry.path).toBe("bracket_rev-B.step")

    await run(lib, { cmd: "material.assign", material: "al-6061-t6" })
    expect(study(made.path).materials.default).not.toBeNull()
    expect(lib.workspace.shown().snapshot().file).toBe(made.path)
    // Never a state to manage: the tab is saved.
    expect(tabsInOrder(lib.workspace.tabs()).every((t) => !t.unsaved)).toBe(true)

    // Undo still works, and is saved too.
    await run(lib, { cmd: "history.undo" })
    expect(study(made.path).materials.default).toBeNull()
    await run(lib, { cmd: "history.redo" })
    expect(study(made.path).materials.default).not.toBeNull()
  })

  it("open a project in place of the blank tab the lobby is on, never beside it", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    expect(tabsInOrder(lib.workspace.tabs()).map((t) => t.file)).toEqual([made.path])
    // A new blank tab (⌘T), then a project opened from its lobby: that tab becomes the project.
    await run(lib, { cmd: "tab.open" })
    const [first] = tabsInOrder(lib.workspace.tabs())
    if (first === undefined) throw new Error("no tabs")
    await run(lib, { cmd: "tab.close", tab: first.id })
    expect(tabsInOrder(lib.workspace.tabs()).map((t) => t.file)).toEqual([null])
    await run(lib, { cmd: "project.open", path: made.path })
    expect(tabsInOrder(lib.workspace.tabs()).map((t) => t.file)).toEqual([made.path])
    // A tab with something in it stays.
    await run(lib, { cmd: "tab.open" })
    await run(lib, { cmd: "material.assign", material: "al-6061-t6" })
    await run(lib, { cmd: "project.create", sample: "robot-arm-link" })
    expect(tabsInOrder(lib.workspace.tabs())).toHaveLength(3)
  })

  it("start from a sample, named as asked", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      sample: "l-bracket",
      name: "支架 試作",
    })
    expect(made.name).toBe("支架 試作")
    expect(existsSync(join(lib.folder, "支架 試作.loadpath.json"))).toBe(true)
    expect(one(await list(lib, "支架"), "支架 試作").state).toBe("ok")
  })

  it("list each project's verdict in words, newest first, and find them by any word", async () => {
    const lib = library()
    await run(lib, { cmd: "project.create", step: downloaded("Hook", "hook") })
    await run(lib, { cmd: "project.create", step: downloaded("Kühlkörper") })
    const view = await list(lib)
    expect(view.folder).toBe(lib.folder)
    expect(view.projects.map((p) => p.name)).toEqual(["Kühlkörper", "Hook"])
    const hook = one(view, "Hook")
    expect(hook.state === "ok" && hook.verdict).toEqual({ state: "unsolved" })
    expect((await list(lib, "kühl")).projects.map((p) => p.name)).toEqual(["Kühlkörper"])
    expect((await list(lib, "nothing like it")).projects).toEqual([])
  })

  it("rebuild the list from the study files when its index is gone or broken", async () => {
    const lib = library()
    await run(lib, { cmd: "project.create", step: downloaded("Bracket") })
    await run(lib, { cmd: "project.create", step: downloaded("Hook", "hook") })
    // Pictures are drawn in the background: compare lists once they are all drawn.
    await lib.workspace.thumbnails?.idle()
    const before = await list(lib)
    const index = join(lib.folder, ".loadpath", "index.json")
    expect(existsSync(index)).toBe(true)

    rmSync(index)
    const fresh = testWorkspace({
      workDir: lib.folder,
      projects: { trash: folderTrash(lib.trash) },
    })
    expect(await answer(fresh, { cmd: "project.list" })).toEqual(before)

    writeFileSync(index, "{ not json")
    const again = testWorkspace({
      workDir: lib.folder,
      projects: { trash: folderTrash(lib.trash) },
    })
    expect(await answer(again, { cmd: "project.list" })).toEqual(before)
  })

  it("rebuild a row whose index entry does not hold a whole project view", async () => {
    const lib = library()
    await run(lib, { cmd: "project.create", step: downloaded("Bracket") })
    const before = await list(lib)
    const index = join(lib.folder, ".loadpath", "index.json")
    // An index an older or broken Loadpath wrote: the file stats match, the view is cut short.
    const written: unknown = JSON.parse(readFileSync(index, "utf8"))
    const text = JSON.stringify(written, (key, value: unknown) =>
      key === "view" && typeof value === "object" && value !== null && "path" in value
        ? { state: "ok", path: value.path }
        : value,
    )
    writeFileSync(index, text)
    const fresh = testWorkspace({
      workDir: lib.folder,
      projects: { trash: folderTrash(lib.trash) },
    })
    const reply = await fresh.execute({ cmd: "project.list" }, maya)
    expect(reply.ok && reply.value).toEqual(before)
  })

  it("rename a project, open or closed, keeping its file's history and its results' place", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    await run(lib, { cmd: "material.assign", material: "al-6061-t6" })
    const history = study(made.path).history
    expect(history.length).toBeGreaterThan(0)

    // Open: the tab follows the file, and later changes land in the new one.
    const renamed = await run(lib, {
      cmd: "project.rename",
      path: made.path,
      name: "Bracket v2",
    })
    expect(renamed.path).toBe(join(lib.folder, "Bracket v2.loadpath.json"))
    expect(existsSync(made.path)).toBe(false)
    expect(study(renamed.path).history).toEqual(history)
    expect(lib.workspace.shown().snapshot().file).toBe(renamed.path)
    await run(lib, { cmd: "history.undo" })
    expect(study(renamed.path).materials.default).toBeNull()
    expect(existsSync(made.path)).toBe(false)

    // Closed: the files move on disk.
    const tab = lib.workspace.tabs().shown.id
    await run(lib, { cmd: "tab.close", tab })
    const closed = readFileSync(renamed.path, "utf8")
    const third = await run(lib, {
      cmd: "project.rename",
      path: renamed.path,
      name: "Bracket v3",
    })
    expect(readFileSync(third.path, "utf8")).toBe(closed)
    expect((await list(lib)).projects.map((p) => p.name)).toEqual(["Bracket v3"])

    // Names that cannot be file names are refused in plain words.
    const bad = await refusal(lib, { cmd: "project.rename", path: third.path, name: "a/b" })
    expect(bad.message).toMatch(/cannot have \//)
    const long = await refusal(lib, {
      cmd: "project.rename",
      path: third.path,
      name: "x".repeat(121),
    })
    expect(long.message).toMatch(/120 characters/)
  })

  it("duplicate a project beside the others under a free name", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    const copy = await run(lib, { cmd: "project.duplicate", path: made.path })
    expect(copy.name).toBe("Bracket copy")
    const second = await run(lib, { cmd: "project.duplicate", path: made.path })
    expect(second.name).toBe("Bracket copy 2")
    expect(study(second.path).geometry.path).toBe("Bracket.step")
  })

  it("move a deleted project's files to the Trash, never delete them, and only for a person", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    const refused = await refusal(lib, { cmd: "project.delete", path: made.path }, claude)
    expect(refused.message).toMatch(/Only a person/)

    const after = await run(lib, { cmd: "project.delete", path: made.path })
    expect(after.projects).toEqual([])
    expect(existsSync(made.path)).toBe(false)
    expect(readdirSync(lib.trash).toSorted()).toEqual(["Bracket.loadpath.json", "Bracket.step"])
    // Its tab closed and cannot be reopened, which would write the files back.
    expect(lib.workspace.tabs().canReopen).toBe(false)
    expect(tabsInOrder(lib.workspace.tabs()).map((t) => t.file)).toEqual([null])
  })

  it("keep a study opened from elsewhere where it is, and say when it is gone or broken", async () => {
    const lib = library()
    const away = tempDir("loadpath-elsewhere-")
    const other = testWorkspace({ workDir: away })
    await other.execute({ cmd: "geometry.import", path: example("l-bracket") }, maya)
    const file = join(away, "Shared bracket.loadpath.json")
    await other.execute({ cmd: "study.save", path: file }, maya)

    const tabs = await run(lib, { cmd: "project.open", path: file }, claude)
    expect(tabs.shown.file).toBe(file)
    const listed = one(await list(lib), "Shared bracket")
    expect(listed).toMatchObject({ state: "ok", where: "elsewhere", path: file })

    writeFileSync(join(lib.folder, "Broken.loadpath.json"), "{ this is not a study")
    await run(lib, { cmd: "tab.close", tab: tabs.shown.id })
    rmSync(file)
    const view = await list(lib)
    expect(one(view, "Shared bracket").state).toBe("missing")
    const broken = one(view, "Broken")
    expect(broken.state).toBe("damaged")
    // Missing ones go last.
    expect(view.projects.at(-1)?.name).toBe("Shared bracket")
    const opened = await refusal(lib, {
      cmd: "project.open",
      path: join(lib.folder, "Broken.loadpath.json"),
    })
    expect(opened.code).toBe("StudyFileInvalid")
  })

  it("read the last verdict from the kept results, and say when it needs a re-run", async () => {
    const lib = library()
    await run(lib, { cmd: "project.create", step: downloaded("Bracket") })
    await setUp(lib)
    await run(lib, { cmd: "study.run" })
    const solved = one(await list(lib), "Bracket")
    expect(solved.state === "ok" && solved.verdict).toMatchObject({
      state: "current",
      outcome: "holds",
    })
    const sf =
      solved.state === "ok" && solved.verdict.state === "current"
        ? solved.verdict.safetyFactor
        : null
    expect(sf).toBeGreaterThan(2)

    // An older Loadpath kept "Holds" beside a failed check: the list says what opening it would.
    const document = solved.path.replace(/\.json$/, ".results/results.json")
    const asWritten = readFileSync(document, "utf8")
    const kept = JSON.parse(asWritten)
    kept.summary.quality = {
      badge: "red",
      checks: [{ id: "convergence", status: "fail", message: "It moved." }],
    }
    writeFileSync(document, JSON.stringify(kept))
    const red = one(await list(lib), "Bracket")
    expect(red.state === "ok" && red.verdict).toMatchObject({ outcome: "unchecked" })
    // Kept before motion was judged: only its part can say, and the list does not load it.
    const older = JSON.parse(asWritten)
    delete older.summary.verdict.motion
    const shown = async (verdict: object) => {
      writeFileSync(document, JSON.stringify({ ...older, summary: { ...older.summary, verdict } }))
      const view = one(await list(lib), "Bracket")
      return view.state === "ok" ? view.verdict : null
    }
    expect(await shown(older.summary.verdict)).toMatchObject({ state: "unopened" })
    // A failure needs no motion to stand.
    const failing = { ...older.summary.verdict, outcome: "fails", pass: false }
    expect(await shown(failing)).toMatchObject({ state: "current", outcome: "fails" })
    writeFileSync(document, asWritten)

    await run(lib, { cmd: "study.set", targetSafetyFactor: 3 })
    const changed = one(await list(lib), "Bracket")
    expect(changed.state === "ok" && changed.verdict.state).toBe("stale")
  }, 120_000)

  it("leave a project whose run is going where it is, so the run's results land beside it", async () => {
    const lib = library()
    const made = await run(lib, { cmd: "project.create", sample: "l-bracket" })
    await setUp(lib)
    const running = lib.workspace.execute({ cmd: "study.run" }, maya)
    while (lib.workspace.shown().snapshot().run.state !== "busy")
      await new Promise((resolve) => setTimeout(resolve, 5))
    const renamed = await refusal(lib, { cmd: "project.rename", path: made.path, name: "Moved" })
    expect(renamed.code).toBe("Busy")
    const deleted = await refusal(lib, { cmd: "project.delete", path: made.path })
    expect(deleted.code).toBe("Busy")
    await lib.workspace.execute({ cmd: "study.cancel" }, maya)
    await running
    expect(existsSync(made.path)).toBe(true)
  }, 120_000)

  it("list 200 projects quickly, and faster still from the index", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    const text = readFileSync(made.path, "utf8")
    for (let i = 1; i < 200; i++)
      writeFileSync(join(lib.folder, `Bracket ${i}.loadpath.json`), text)
    const coldStart = performance.now()
    expect((await list(lib)).projects).toHaveLength(200)
    const cold = performance.now() - coldStart
    const warmStart = performance.now()
    expect((await list(lib)).projects).toHaveLength(200)
    const warm = performance.now() - warmStart
    // Measured on a busy laptop: about 250 ms cold and 40 ms warm. The bounds leave room for load.
    expect(cold).toBeLessThan(3000)
    expect(warm).toBeLessThan(500)
  })

  it("draw each project's picture in the background, once per change", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    await list(lib)
    await lib.workspace.thumbnails?.idle()
    const first = one(await list(lib), "Bracket")
    expect(first.state === "ok" && first.thumbnail).toMatch(/^[0-9a-f]+-[0-9a-f]+$/)
    const key = first.state === "ok" ? first.thumbnail : null
    const png = await lib.workspace.picture(`${key}-dark.png`)
    expect(
      Buffer.from(png ?? [])
        .subarray(1, 4)
        .toString(),
    ).toBe("PNG")
    expect(await lib.workspace.picture(`${key}-light.png`)).not.toBeNull()
    expect(await lib.workspace.picture("../../etc/passwd")).toBeNull()
    expect(made.path).toBeTruthy()
  })

  it("open no tab and draw no picture once the workspace is closing, whatever tabs it has", async () => {
    const lib = library()
    const made = await run(lib, {
      cmd: "project.create",
      step: downloaded("Bracket"),
    })
    // A tab opened after the workspace was made: it must still end after the workspace stops.
    await run(lib, { cmd: "tab.open" })
    const warn = vi.spyOn(console, "warn")
    try {
      const closing = lib.workspace.close()
      const reply = await lib.workspace.execute({ cmd: "tab.open" }, maya)
      lib.workspace.thumbnails?.request(made.path)
      await lib.workspace.thumbnails?.idle()
      await closing
      expect(reply.ok === false && reply.error.code).toBe("NoTabs")
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})
