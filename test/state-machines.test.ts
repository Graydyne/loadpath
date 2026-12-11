import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

/*
 * Guard A: lifecycle state lives in one union with one writer, and time enters through one
 * clock. The state-machine audit's bugs were a value read at the wrong moment (a study read after
 * an await), a second copy of state some module kept, and flags flipped by timers. This scan
 * fails on each of those shapes. An existing hit outside this work is listed with its reason;
 * the list only shrinks.
 */

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx)$/

const files = (...dirs: string[]) =>
  dirs.flatMap((d) => walk(join(ROOT, d))).filter((f) => CODE.test(f))

const source = (file: string) => stripComments(readFileSync(file, "utf8"))
const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length

/**
 * Every read of `pattern` that comes after an `await` in the same block: the value may have
 * changed while the await was pending. Callbacks written after the await count too (stricter
 * than needed, never looser).
 */
export const readsAfterAwait = (text: string, pattern: RegExp): number[] => {
  const hits = new Set<number>()
  // The keyword, not a method named await (Deferred.await).
  for (const awaited of text.matchAll(/(?<!\.)\bawait\b/g)) {
    let depth = 0
    let end = text.length
    for (let i = awaited.index; i < text.length; i++) {
      const c = text[i]
      if (c === "{") depth += 1
      else if (c === "}") {
        depth -= 1
        if (depth < 0) {
          end = i
          break
        }
      }
    }
    const after = text.slice(awaited.index, end)
    for (const read of after.matchAll(new RegExp(pattern.source, "g")))
      hits.add(lineOf(text, awaited.index + read.index))
  }
  return [...hits].toSorted((a, b) => a - b)
}

/** Session state that a handler must capture before it awaits, never read again after. */
const SESSION_STATE = /\bcore\.(timeline\.present|job|file)\b(?!\s*=[^=])/

describe("session-core: no session state read after an await", () => {
  it("the scan finds a read after an await, and not one before it", () => {
    const planted = `async () => {\n const s = core.timeline.present\n await write(s)\n mark(core.timeline.present)\n}`
    expect(readsAfterAwait(planted, SESSION_STATE)).toEqual([4])
    expect(readsAfterAwait("async () => { core.job; await x() }", SESSION_STATE)).toEqual([])
  })

  it("holds for every module of the session core", () => {
    const found = files("packages/session-core/src").flatMap((f) => {
      // Committing through a reducer reads the current state on purpose: that is the atomic step.
      const text = source(f).replace(
        /core\.file = reduceFile\(core\.file/g,
        "core.file = reduceFile(_",
      )
      return readsAfterAwait(text, SESSION_STATE).map((n) => `${relative(ROOT, f)}:${n}`)
    })
    expect(found).toEqual([])
  })
})

/** Every assignment matching `pattern` in the session core, as "file:line". */
const writes = (pattern: RegExp) =>
  files("packages/session-core/src").flatMap((f) =>
    [...source(f).matchAll(new RegExp(pattern.source, "g"))].map(
      (m) => `${relative(ROOT, f)}:${lineOf(source(f), m.index)}`,
    ),
  )

describe("one writer per session union", () => {
  it("writes core.job only in jobs.ts's setJob", () => {
    const setJob = /const setJob = [\s\S]*?\n}\n/.exec(
      source(join(ROOT, "packages/session-core/src/jobs.ts")),
    )
    const inSetJob = (setJob?.[0] ?? "").match(/\bcore\.job\s*=[^=]/g) ?? []
    expect(inSetJob.length).toBeGreaterThan(0)
    expect(writes(/\bcore\.job\s*=[^=]/)).toHaveLength(inSetJob.length)
  })

  it("writes core.file only through reduceFile", () => {
    const all = writes(/\bcore\.file\s*=[^=]/)
    const reduced = writes(/\bcore\.file\s*=\s*reduceFile\(/)
    expect(all).toEqual(reduced)
  })
})

describe("snapshots are ordered only by snapshotOrder", () => {
  it("never compares a snapshot version with < or > outside contracts", () => {
    const found = files("apps", "packages")
      .filter((f) => !f.endsWith("packages/contracts/src/snapshot.ts") && !f.includes("/test/"))
      .flatMap((f) => {
        const text = source(f)
        return [...text.matchAll(/\.version\s*[<>]|[<>]=?\s*\w+(\?)?\.version\b/g)].map(
          (m) => `${relative(ROOT, f)}:${lineOf(text, m.index)}`,
        )
      })
    expect(found).toEqual([])
  })
})

/*
 * Time and flags in the modules that hold lifecycle state. Each existing hit has its reason; a
 * new one fails. Move the state into a union with a reducer (state/run.ts is the model) and let
 * time in through one injected clock instead of adding to this list.
 */
const LIFECYCLE = [
  ...files("apps/web/src/state", "packages/session-core/src"),
  ...files("apps/web/src/lib").filter((f) => /\/agent-[^/]*\.ts$/.test(f)),
  join(ROOT, "apps/desktop/src/main.ts"),
]

const KNOWN_TIMERS: Readonly<Record<string, string>> = {
  "apps/web/src/state/session-store.ts":
    "agent activity and playback timers (audit #4 and #12); the UI agent is replacing them with one AgentActivity union driven by run events",
  "apps/web/src/state/ui-store.ts": "transient UI notices that fade; not session state",
  "apps/web/src/state/viewer-sync.ts":
    "the camera grace window compares the user's last touch with now; tests pass the time in",
  "apps/desktop/src/main.ts": "the screenshot mode waits for the first paint before capturing",
  "packages/session-core/src/standards.ts":
    "the company standards file is looked at again every checkMs (tests shorten it), so a file the person fixes applies with no command",
  "packages/session-core/src/follow.ts":
    "the part-file watch waits for a CAD export to stop writing before it reads it (settleMs, which tests shorten), checks the file every checkMs for a change the system's watch missed, and starts an automatic re-run after the change that asked for it",
}

const KNOWN_LETS: Readonly<Record<string, string>> = {
  "apps/web/src/state/session-store.ts":
    "the attached client, the refresh coalescer and agent activity timers (audit #4, #12, #14); the UI agent owns them",
  "apps/web/src/state/ui-store.ts": "the notice timer; UI only",
  "apps/desktop/src/main.ts":
    "the app lifecycle flags (audit #15: stopping, closing, quitting) and the Dock's failure count",
}

/** Hits of `pattern` in lifecycle modules, outside the files listed with a reason. */
const offenders = (pattern: RegExp, known: Readonly<Record<string, string>>) =>
  LIFECYCLE.flatMap((f) => {
    const rel = relative(ROOT, f)
    if (rel in known) return []
    const text = source(f)
    return [...text.matchAll(new RegExp(pattern.source, "gm"))].map(
      (m) => `${rel}:${lineOf(text, m.index)}`,
    )
  })

describe("time and flags in lifecycle modules", () => {
  it("reads the time and sets timers only where a reason is written down", () => {
    expect(offenders(/\b(setTimeout|setInterval)\s*\(|\bDate\.now\s*\(/, KNOWN_TIMERS)).toEqual([])
  })

  it("keeps no module-scope `let` (a flag, a timer, a 'last seen at') outside the list", () => {
    expect(offenders(/^let\s/, KNOWN_LETS)).toEqual([])
  })

  it("lists only files that still need their reason", () => {
    const stale = [...Object.keys(KNOWN_TIMERS), ...Object.keys(KNOWN_LETS)].filter((rel) => {
      const text = source(join(ROOT, rel))
      return rel in KNOWN_TIMERS && rel in KNOWN_LETS
        ? false
        : !/\b(setTimeout|setInterval)\s*\(|\bDate\.now\s*\(|^let\s/m.test(text)
    })
    expect(stale).toEqual([])
  })
})

/*
 * Every resource ends. The worst lifecycle bugs were a thing that kept running after its owner
 * closed: a recovery timer that wrote after its session ended (45ba55d), a closed tab whose session
 * kept watching its part, re-ran and autosaved where no one saw it, and an autosave timer with no
 * way to stop it. A resource that runs on its own is stopped where its owner ends, and a tab leaves
 * the workspace only by being retired, which ends its session.
 */

/** Top-level functions (`const name =` or `function name` at column 0) and their text. */
const topLevel = (text: string) =>
  [...text.matchAll(/^(?:export )?(?:const|function) (\w+)[\s\S]*?\n}\n?/gm)].map((m) => ({
    name: m[1] ?? "",
    body: m[0],
    at: m.index,
  }))

/** A module that sets a timer or watches a file: what it makes must be stopped. */
const RUNS_ON_ITS_OWN = /\b(setTimeout|setInterval)\s*\(|\.after\s*\(|\.watch\s*\(/

/** What session.ts makes from the core: `name = ... factory(core`. */
export const madeFromCore = (text: string) =>
  [...text.matchAll(/(\w+)\s*=(?!=)[^\n]*?\b((?:create|watch)[A-Z]\w*)\(\s*core\b/g)].map((m) => ({
    name: m[1] ?? "",
    factory: m[2] ?? "",
  }))

/** Is `name` stopped in `body`: `name.stop(`, `name?.stop(` or, for a stop function, `name()`. */
export const stopsIn = (body: string, name: string) =>
  new RegExp(`\\b${name}(\\?\\.|\\.)stop\\(|\\b${name}\\(\\)`).test(body)

describe("every resource ends", () => {
  const sessionFile = join(ROOT, "packages/session-core/src/session.ts")
  const sessionText = source(sessionFile)
  const moduleOf = (factory: string) =>
    files("packages/session-core/src").find((f) =>
      new RegExp(`^export (const|function) ${factory}\\b`, "m").test(source(f)),
    )

  it("the scans find what they look for", () => {
    expect(
      madeFromCore(
        "  recovery = x === null ? null : createRecovery(core, x)\n  const stop = watchY(core)",
      ),
    ).toEqual([
      { name: "recovery", factory: "createRecovery" },
      { name: "stop", factory: "watchY" },
    ])
    expect(stopsIn("await autosave?.stop(last)", "autosave")).toBe(true)
    expect(stopsIn("stopStandards()", "stopStandards")).toBe(true)
    expect(stopsIn("await recovery?.flush()", "recovery")).toBe(false)
  })

  it("stops, where a session ends, everything session.ts makes that sets a timer or watches", () => {
    const stopAll = topLevel(sessionText)
      .flatMap((f) => [...f.body.matchAll(/const stopAll = async \(\) => \{[\s\S]*?\n {2}\}\n/g)])
      .map((m) => m[0])
      .join("")
    expect(stopAll, "session.ts ends everything in one stopAll, which end calls").not.toBe("")
    expect(/end: \(\) => \{[\s\S]*?stopAll\(\)/.test(sessionText)).toBe(true)
    const running = madeFromCore(sessionText).filter(({ factory }) => {
      const file = moduleOf(factory)
      return file !== undefined && RUNS_ON_ITS_OWN.test(source(file))
    })
    // The four known today; a new one joins them without changing this test.
    expect(running.map((r) => r.factory)).toEqual(
      expect.arrayContaining([
        "createRecovery",
        "createAutosave",
        "createWatcher",
        "watchStandards",
      ]),
    )
    expect(running.filter(({ name }) => !stopsIn(stopAll, name))).toEqual([])
  })

  it("lets a tab leave the workspace's tab map only through retire, which ends its session", () => {
    const text = source(join(ROOT, "packages/session-core/src/workspace.ts"))
    const retire = /const retire = [\s\S]*?\n {2}\}\n/.exec(text)?.[0] ?? ""
    expect(retire).toContain("tab.session.end()")
    expect(retire.match(/\btabs\.delete\(/g) ?? []).toHaveLength(1)
    expect(text.match(/\btabs\.delete\(/g) ?? []).toHaveLength(1)
  })
})

/*
 * Flags inside factories. A `let done = false` or `let pending = null` in a function that returns
 * an object of closures is lifecycle state the module-scope check above cannot see: two of them
 * combine in ways no one meant (stopped but writing; closed but watching). Make it one union with
 * one writer instead (session.ts `life`, autosave.ts `state`). Each existing one is listed with
 * its reason; the list only shrinks.
 */
const FACTORY_SCOPE = [
  ...files("packages/session-core/src"),
  ...files("apps/server/src").filter((f) => /\/agent-[^/]*\.ts$/.test(f)),
]

const KNOWN_FLAGS: Readonly<Record<string, string>> = {
  "packages/session-core/src/state.ts:ended":
    "makeCore refuses new scratch folders once set; one-way, set only by endScratch, which session end calls first",
  "packages/session-core/src/session.ts:cached":
    "the snapshot cache, cleared on every change; a memo, not a state",
  "packages/session-core/src/session.ts:recovery":
    "the recovery handle, null when the host keeps no copies; made once, before the core's first change, and stopped in stopAll",
  "packages/session-core/src/session.ts:autosave":
    "the autosave handle, null when the host saves only on study.save; made once and stopped in stopAll",
  "packages/session-core/src/session.ts:watcher":
    "the part-file watcher, made after the core it watches; made once and stopped in stopAll",
  "packages/session-core/src/selection.ts:latest":
    "the last selection a connection reported; a value, replaced whole",
  "packages/session-core/src/workspace.ts:paused":
    "who paused agents, repeated on new tabs; a value, replaced whole by agents.pause",
  "packages/session-core/src/workspace.ts:standardsChoice":
    "the person's standards.use, repeated on new tabs; a value, replaced whole",
  "packages/session-core/src/workspace.ts:changing":
    "coalesces tab pushes to one per microtask; reset in the same microtask",
  "packages/session-core/src/workspace.ts:ended":
    "one-way: the workspace opens no session once it ends; set only by end",
  "packages/session-core/src/workspace.ts:fresh":
    "the blank tab made before the last tab closes, inside one serialized tab command",
  "packages/session-core/src/autosave.ts:cancelTimer":
    "the debounce timer's cancel; dropped by stop, and schedule arms none once stopped",
  "packages/session-core/src/recovery.ts:written":
    "the study the recovery copy holds; a value compared with the study now",
  "packages/session-core/src/recovery.ts:cancelTimer":
    "the debounce timer's cancel; dropped by stop",
  "packages/session-core/src/recovery.ts:stopped":
    "one-way, set only by stop; the module predates the union rule (fold into a writing | stopped state as autosave.ts has)",
  "packages/session-core/src/follow.ts:followed":
    "the one file followed now; replaced whole by sync, ended by stop",
  "packages/session-core/src/follow.ts:stopped":
    "one-way, set only by stop; queued re-runs check it",
  "packages/session-core/src/follow.ts:attempted":
    "the part version an automatic re-run was last started for; a value, so each change re-runs once",
  "packages/session-core/src/follow.ts:ended": "one-way per followed file, set only by its end",
  "packages/session-core/src/follow.ts:looking":
    "the look coalescer (audit #14): one look at a time; due to become one coalesced() helper",
  "packages/session-core/src/follow.ts:again":
    "the look coalescer (audit #14): a change during a look asks for another",
  "packages/session-core/src/follow.ts:last":
    "the last stamp seen inside one settle loop; a local value",
  "packages/session-core/src/projects/thumbnails.ts:working":
    "the picture job in progress, awaited by idle and stop",
  "packages/session-core/src/projects/thumbnails.ts:stopped":
    "one-way, set only by stop; no picture is drawn after it",
  "packages/session-core/src/projects/thumbnails.ts:pictures":
    "the pictures one draw produced; a local value",
  "packages/session-core/src/projects/library.ts:index":
    "the projects index, read once and replaced whole; a cache",
  "apps/server/src/agent-token-keeper.ts:endpoint": "the endpoint now; a value, replaced whole",
  "apps/server/src/agent-token-keeper.ts:fileError":
    "the last token file problem; a value reported in words",
  "apps/server/src/agent-token-keeper.ts:endpointError":
    "the last endpoint problem; a value reported in words",
  "apps/server/src/agent-token-keeper.ts:reported":
    "the problem last reported, so each is reported once",
  "apps/server/src/agent-token-keeper.ts:watcher":
    "the token folder's watcher; replaced on error, closed by close (audit #13: keepWatching after close)",
  "apps/server/src/agent-token-keeper.ts:closed": "one-way, set only by close (audit #13)",
  "apps/server/src/agent-token-keeper.ts:kept": "whether the token file was ever kept; one-way",
  "apps/server/src/agent-token-keeper.ts:running":
    "the check coalescer (audit #14): the check in progress",
  "apps/server/src/agent-token-keeper.ts:again":
    "the check coalescer (audit #14): a change during a check asks for another",
}

/** `let name ... = true | false | null` in a top-level function that returns an object. */
export const factoryFlags = (text: string): string[] =>
  topLevel(text)
    .filter((f) => /\n {2}return \{/.test(f.body))
    .flatMap((f) =>
      [...f.body.matchAll(/^\s+let\s+(\w+)\b[^\n]*=\s*(true|false|null)\s*$/gm)].map(
        (m) => m[1] ?? "",
      ),
    )

describe("flags inside factories", () => {
  it("the scan finds a flag in a factory, and not in a plain function", () => {
    const factory =
      "export const createX = () => {\n  let done = false\n  return {\n    a: 1,\n  }\n}\n"
    const plain =
      "export const sum = () => {\n  let total: number | null = null\n  return total\n}\n"
    expect(factoryFlags(factory)).toEqual(["done"])
    expect(factoryFlags(plain)).toEqual([])
  })

  it("keeps no `let x = true | false | null` in a factory outside the list", () => {
    const found = FACTORY_SCOPE.flatMap((f) =>
      factoryFlags(source(f)).map((name) => `${relative(ROOT, f)}:${name}`),
    )
    expect(found.filter((key) => !(key in KNOWN_FLAGS))).toEqual([])
    // Lists only flags that are still there.
    expect(Object.keys(KNOWN_FLAGS).filter((key) => !found.includes(key))).toEqual([])
  })
})
