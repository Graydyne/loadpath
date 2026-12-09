import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  GeometryIndexSchema,
  LOADPATH_ERROR_CODES,
  PROBLEM_CODES,
  LoadpathErrorReplySchema,
  ResultSummarySchema,
  SessionEventSchema,
  decodeOrError,
  formatDirection,
  parseDirection,
  progressOf,
  FaceIdSchema,
} from "../src"

describe("Direction", () => {
  it("accepts axes and normalises vectors", () => {
    const r = parseDirection([3, 0, 4])
    expect(Result.isSuccess(r) && r.success.vector).toEqual([0.6, 0, 0.8])
    expect(Result.isSuccess(r) && formatDirection(r.success)).toBe("(0.6, 0, 0.8)")
    const axis = parseDirection("-Z")
    expect(Result.isSuccess(axis) && formatDirection(axis.success)).toBe("−Z")
  })

  it("rejects zero vectors and unknown strings", () => {
    expect(Result.isFailure(parseDirection([0, 0, 0]))).toBe(true)
    expect(Result.isFailure(parseDirection("down"))).toBe(true)
  })
})

const decodeEvent = (e: unknown) =>
  decodeOrError(SessionEventSchema, e, { what: "event", code: "InvalidCommand" })

describe("boundary schemas", () => {
  it("decodes a geometry index and names a bad field", () => {
    const index = {
      source: { kind: "step", path: "a.step", sha256: "x", units: "mm" },
      bodies: [],
      faces: [
        {
          id: "f1",
          kind: "plane",
          area: 1,
          centroid: [0, 0, 0],
          normal: [0, 0, 1],
          bbox: { min: [0, 0, 0], max: [1, 1, 0] },
          adjacent: [],
          fingerprint: "p",
        },
      ],
      edges: [],
      interfaces: [],
    }
    expect(
      Result.isSuccess(
        decodeOrError(GeometryIndexSchema, index, {
          what: "geometry index",
          code: "InvalidCommand",
        }),
      ),
    ).toBe(true)
    const bad = { ...index, faces: [{ ...index.faces[0], kind: "nurbs" }] }
    const r = decodeOrError(GeometryIndexSchema, bad, {
      what: "geometry index",
      code: "MesherOutputInvalid",
    })
    expect(Result.isFailure(r) && r.failure.message).toContain(
      'field "faces[0].kind" must be one of "plane"',
    )
  })

  it("requires the quality block in a result summary", () => {
    const summary = {
      analysis: "static",
      status: "ok",
      verdict: {
        outcome: "holds",
        headline: "Holds: safety factor 2.1.",
        detail: "SF 2.1",
        pass: true,
        notes: [],
      },
      peaks: {
        governing: { at: [0, 0, 0], region: "hole1 edge", faces: [FaceIdSchema.make("f1")] },
        vonMises: { value: 120, unit: "MPa", trusted: true },
        displacement: { value: 0.2, unit: "mm", at: [0, 0, 0], region: "tab" },
        safetyFactor: { min: 2.3, target: 2, belowTarget: 0 },
      },
      reactions: [],
      appliedTotal: [0, 0, -500],
      mesh: { nodes: 1, elements: 1, size: 1 },
      singularities: [],
      limits: { yield: 276, maxDisplacement: null },
      units: { length: "mm", force: "N", stress: "MPa" },
    }
    const r = decodeOrError(ResultSummarySchema, summary, {
      what: "result summary",
      code: "InvalidCommand",
    })
    expect(Result.isFailure(r) && r.failure.message).toBe(
      'Invalid result summary: field "quality" is required.',
    )
  })

  it("says who started the run on every run event", () => {
    const claude = { kind: "agent", name: "Claude" } as const
    for (const e of [
      { type: "run.progress", progress: progressOf("solving", 0.1) },
      { type: "run.cancelled", kind: "run", by: { kind: "human", name: "Maya" } },
    ]) {
      const decode = Schema.decodeUnknownSync(SessionEventSchema)
      expect(decode({ ...e, author: claude })).toMatchObject({ author: claude })
      expect(() => decode(e), e.type).toThrow()
    }
  })

  it("decodes session events by type", () => {
    const r = decodeOrError(
      SessionEventSchema,
      {
        type: "run.progress",
        author: { kind: "agent", name: "Claude" },
        progress: { stage: "meshing", withinStage: 0.4, overall: 0.12 },
      },
      { what: "event", code: "InvalidCommand" },
    )
    expect(Result.isSuccess(r)).toBe(true)
  })

  it("decodes study.changed events with their reason, and an undo with who moved what", () => {
    expect(Result.isSuccess(decodeEvent({ type: "study.changed", reason: "open" }))).toBe(true)
    const by = { kind: "human", name: "Maya" }
    const entry = {
      id: "h-2",
      cmd: { cmd: "item.remove", id: "load-1" },
      author: { kind: "agent", name: "Claude" },
      at: "2026-12-07T00:00:00Z",
      sentence: "Removed the force on the top face",
    }
    for (const reason of ["undo", "redo"]) {
      expect(
        Result.isSuccess(decodeEvent({ type: "study.changed", reason, by, entries: [entry] })),
        reason,
      ).toBe(true)
      // An undo that does not say who moved what cannot be phrased: it is refused.
      expect(Result.isFailure(decodeEvent({ type: "study.changed", reason })), reason).toBe(true)
    }
    const bad = decodeOrError(
      SessionEventSchema,
      { type: "study.changed", reason: "reload" },
      { what: "event", code: "InvalidCommand" },
    )
    expect(Result.isFailure(bad)).toBe(true)
  })

  it("accepts a refused summary with no displacement peak", () => {
    const refused = {
      analysis: "static",
      status: "refused",
      verdict: {
        outcome: "refused",
        headline: "No result",
        detail: "Equilibrium failed.",
        pass: null,
        notes: [],
      },
      quality: { badge: "red", checks: [] },
      peaks: {
        governing: null,
        vonMises: {
          value: null,
          unit: "MPa",
          trusted: false,
          min: null,
        },
        displacement: { value: null, unit: "mm", at: [0, 0, 0], region: "", min: null },
        safetyFactor: { min: null, target: 2, belowTarget: null },
      },
      reactions: [],
      appliedTotal: [0, 0, 0],
      mesh: { nodes: 0, elements: 0, size: 0 },
      run: {
        toolchain: {
          loadpath: "0.0.0",
          ccx: "2.24",
          linearSolver: null,
          gmsh: "4.15.2",
          occ: "8.0.2",
          elementType: "C3D10",
          meshSize: 2,
        },
        change: null,
      },
      singularities: [],
      limits: { yield: 276, maxDisplacement: null },
      units: { length: "mm", force: "N", stress: "MPa" },
    }
    const r = decodeOrError(ResultSummarySchema, refused, {
      what: "result summary",
      code: "InvalidCommand",
    })
    expect(Result.isSuccess(r)).toBe(true)
  })

  it("rejects error codes outside the closed list", () => {
    const ok = { code: "Busy", message: "Busy.", fix: "Wait.", retry: "safe" }
    const what = { what: "error", code: "InvalidCommand" } as const
    expect(Result.isSuccess(decodeOrError(LoadpathErrorReplySchema, ok, what))).toBe(true)
    const typo = { ...ok, code: "Bussy" }
    const r = decodeOrError(LoadpathErrorReplySchema, typo, what)
    expect(Result.isFailure(r) && r.failure.message).toContain('did you mean "Busy"')
  })
})

describe("LOADPATH_ERROR_CODES", () => {
  it("includes the codes the MCP layer raises, so every Loadpath error is one closed union", () => {
    expect(LOADPATH_ERROR_CODES).toEqual(
      expect.arrayContaining([
        "InvalidArguments",
        "NotASetupCommand",
        "UnknownTool",
        "UnexpectedResult",
        "AppNotRunning",
        "AppDisconnected",
        "BridgeError",
        "InternalError",
      ]),
    )
  })

  it("is the table in docs/ARCHITECTURE.md, code for code", () => {
    const doc = readFileSync(join(import.meta.dirname, "../../../docs/ARCHITECTURE.md"), "utf8")
    const section = doc.slice(doc.indexOf("### Error codes"), doc.indexOf("## Study file"))
    const documented = [...section.matchAll(/^\|[^|]+\|(.+)\|$/gm)]
      .flatMap((m) => [...(m[1] ?? "").matchAll(/`([A-Za-z]+)`/g)].map((c) => c[1] ?? ""))
      .toSorted()
    expect(documented).toEqual([...LOADPATH_ERROR_CODES].toSorted())
  })

  it("lists every pre-solve problem code in docs/ARCHITECTURE.md, code for code", () => {
    const doc = readFileSync(join(import.meta.dirname, "../../../docs/ARCHITECTURE.md"), "utf8")
    const section = doc.slice(doc.indexOf("## Pre-solve checks"), doc.indexOf("## Adapters"))
    const documented = [...section.matchAll(/^\| `([A-Za-z]+)` +\|/gm)]
      .map((m) => m[1] ?? "")
      .toSorted()
    expect(documented).toEqual([...PROBLEM_CODES].toSorted())
  })
})
