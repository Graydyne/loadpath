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
