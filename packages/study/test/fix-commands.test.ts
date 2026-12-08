import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import {
  type LoadpathError,
  commandCatalog,
  commandText,
  type Problem,
  decodeCommand,
  encodeCommand,
} from "@loadpath/contracts"
import { formatRematch } from "@loadpath/text"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Study,
  attachGeometry,
  checkStudy,
  emptyStudy,
  parseStudy,
  serializeStudy,
} from "../src"
import { bracket, bracketWithLooseBlock } from "./fixtures"
import { applyAll, bracketStudy, tryApply, withGeometry } from "./helpers"

/*
 * Every command shown in user or agent text must be one an agent can send as written. This
 * collects that text (problem fixes, error fixes, re-match notes, the skill files agents read)
 * and decodes each embedded {"cmd" ...} exactly as the session would.
 */

const ROOT = join(import.meta.dirname, "../../..")

/** Each `{"cmd" ...}` object written into `text`, as its JSON source. */
const fragments = (text: string): string[] => {
  const found: string[] = []
  for (let start = text.indexOf('{"cmd"'); start >= 0; start = text.indexOf('{"cmd"', start + 1)) {
    let depth = 0
    let quoted = false
    for (let i = start; i < text.length; i += 1) {
      const c = text[i]
      if (quoted) {
        if (c === "\\") i += 1
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = true
      else if (c === "{") depth += 1
      else if (c === "}" && --depth === 0) {
        found.push(text.slice(start, i + 1))
        break
      }
    }
  }
  return found
}

/** "where: why" for every fragment in `text` that does not decode as a command. */
const undecodable = (where: string, text: string): string[] =>
  fragments(text).flatMap((fragment) => {
    let json: unknown
    try {
      json = JSON.parse(fragment)
    } catch {
      return [`${where}: not JSON: ${fragment}`]
    }
    return Result.match(decodeCommand(json), {
      onSuccess: () => [],
      onFailure: (e) => [`${where}: ${fragment}: ${e.message}`],
    })
  })

const failure = (result: Result.Result<unknown, LoadpathError>): LoadpathError => {
  if (Result.isSuccess(result)) throw new Error("expected a failure")
  return result.failure
}

const reopened = (study: Study): Study => {
  const parsed = parseStudy(serializeStudy(study))
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
  return parsed.success
}

/** A study file edited so support-2 is sliding on a hole, as an older Loadpath allowed. */
const slidingOnHole = (): Study => {
  const study = applyAll(bracketStudy(), [{ cmd: "support.add", kind: "fixed", target: "hole1" }])
  const file = JSON.parse(serializeStudy(study)) as {
    items: { id: string; command: { kind: string } }[]
  }
  for (const i of file.items) if (i.id === "support-2") i.command.kind = "sliding"
  const parsed = parseStudy(JSON.stringify(file))
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
  return attachGeometry(parsed.success, bracket()).study
}

/** Studies that between them raise every problem the checks write a fix for. */
const problemStudies = (): Study[] => {
  const base = bracketStudy()
  const uncertain = applyAll(withGeometry(bracket({ holes: [[35, 20]] })), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "selection.name", name: "holes.one", target: "hole1" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  ])
  const twoHoles = bracket({
    holes: [
      [35, 12],
      [35, 28],
    ],
  })
  return [
    emptyStudy,
    reopened(base),
    attachGeometry(uncertain, twoHoles).study,
    attachGeometry(base, bracket({ holes: [] })).study,
    applyAll(withGeometry(bracketWithLooseBlock()), [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    ]),
    slidingOnHole(),
    applyAll(base, [
      { cmd: "load.add", kind: "gravity", value: "1000 g", direction: "-Z" },
      { cmd: "load.add", kind: "pressure", target: "face.top", value: "5000 MPa" },
      { cmd: "load.add", kind: "force", target: "f3", value: "5000 kN", direction: "-Z" },
      { cmd: "load.add", kind: "force", target: "hole1", value: "1 N", direction: "-Z" },
    ]),
  ]
}

describe("commands shown in text", () => {
  it("finds every command in a sentence", () => {
    expect(fragments('Run {"cmd":"study.run"} or {"cmd":"item.remove","id":"a{b}"}.')).toEqual([
      '{"cmd":"study.run"}',
      '{"cmd":"item.remove","id":"a{b}"}',
    ])
  })

  it("decode, in every problem's fix", () => {
    const problems: Problem[] = problemStudies().flatMap((s) => [...checkStudy(s)])
    const codes = new Set(problems.map((p) => p.code))
    for (const code of [
      "NoGeometry",
      "NoMaterial",
      "NoSupports",
      "NoLoads",
      "SelectorUnresolved",
      "FreeBody",
      "SlidingNeedsPlane",
      "SuspiciousMagnitude",
      "LoadOnSupportedFace",
    ]) {
      expect(codes).toContain(code)
    }
    expect(problems.flatMap((p) => undecodable(p.code, p.fix))).toEqual([])
  })

  it("decode, and are shown in the fix, when a problem carries one", () => {
    const withCommand = problemStudies()
      .flatMap((s) => [...checkStudy(s)])
      .filter((p) => p.command !== undefined)
    expect(new Set(withCommand.map((p) => p.code))).toEqual(
      new Set(["NoGeometry", "SelectorUnresolved", "FreeBody", "SuspiciousMagnitude"]),
    )
    for (const p of withCommand) {
      const decoded = decodeCommand(p.command)
      expect(Result.isSuccess(decoded), `${p.code}: ${JSON.stringify(p.command)}`).toBe(true)
      expect(fragments(p.fix).map((f) => JSON.parse(f) as unknown)).toContainEqual(p.command)
    }
  })

  it("decode, in the errors setup commands fail with", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "selection.name", name: "holes.both", target: "holes.mount[*]" },
    ])
    const lostSet = attachGeometry(study, bracket({ holes: [] })).study
    const errors = [
      failure(tryApply(emptyStudy, { cmd: "support.add", kind: "fixed", target: "hole1" })),
      failure(tryApply(study, { cmd: "selection.remove", name: "nope" })),
      failure(tryApply(study, { cmd: "selection.remove", name: "holes.mount" })),
      failure(tryApply(lostSet, { cmd: "support.add", kind: "fixed", target: "holes.mount" })),
      failure(
        tryApply(study, {
          cmd: "support.add",
          kind: "fixed",
          target: { query: ">X and %CYLINDER" },
        }),
      ),
    ]
    expect(errors.flatMap((e) => undecodable(e._tag, `${e.message} ${e.fix}`))).toEqual([])
    expect(errors.flatMap((e) => fragments(e.fix)).length).toBeGreaterThanOrEqual(5)
  })

  it("decode, in every command's own decoding errors and examples", () => {
    const texts = commandCatalog.flatMap((spec) => {
      const e = failure(decodeCommand({ cmd: spec.name, unexpected: { nested: true } }))
      return [`${spec.name}: ${e.message} ${e.fix}`, ...spec.examples.map(commandText)]
    })
    const both = [
      failure(decodeCommand({ cmd: "geometry.query", target: "hole1", query: { kind: "hole" } })),
      failure(decodeCommand({ cmd: "history.undo", steps: 1, to: "h-1" })),
    ]
    expect(
      [...texts, ...both.map((e) => `${e.message} ${e.fix}`)].flatMap((t) => undecodable("", t)),
    ).toEqual([])
    expect(both.flatMap((e) => fragments(`${e.message} ${e.fix}`)).length).toBeGreaterThanOrEqual(2)
  })

  it("decode, in the re-match note for a different part", () => {
    const study = applyAll(withGeometry(), [{ cmd: "support.add", kind: "fixed", target: "hole2" }])
    const { report } = attachGeometry(study, bracket({ holes: [] }))
    const note = formatRematch(report, { items: [], selections: [] }) ?? ""
    expect(fragments(note)).not.toEqual([])
    expect(undecodable("rematch", note)).toEqual([])
  })

  it("decode, in the skills agents read", () => {
    const docs = [join(ROOT, "packages/mcp/src/skill"), join(ROOT, "skills")]
      .flatMap(function walk(dir: string): string[] {
        return readdirSync(dir).flatMap((n) => {
          const p = join(dir, n)
          return statSync(p).isDirectory() ? walk(p) : p.endsWith(".md") ? [p] : []
        })
      })
      .map((p) => [relative(ROOT, p), readFileSync(p, "utf8")] as const)
    expect(docs.flatMap(([, text]) => fragments(text)).length).toBeGreaterThan(10)
    expect(docs.flatMap(([where, text]) => undecodable(where, text))).toEqual([])
  })

  it("round-trip: a decoded fix encodes back to what the text shows", () => {
    const [problem] = checkStudy(reopened(bracketStudy()))
    const command = Result.getOrThrow(decodeCommand(problem?.command))
    expect(encodeCommand(command)).toEqual(problem?.command)
  })
})
