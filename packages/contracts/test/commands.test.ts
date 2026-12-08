import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  MESH_PRESETS,
  QUERY_KINDS,
  commandSpec,
  type Command,
  type LoadpathError,
  commandCatalog,
  decodeCommand,
  encodeCommand,
  isMutating,
} from "../src"

const ok = (json: unknown): Command => {
  const r = decodeCommand(json)
  if (Result.isFailure(r)) throw new Error(`${r.failure.message} ${r.failure.fix}`)
  return r.success
}

const pick = (target: string) => {
  const c = ok({ cmd: "support.add", kind: "fixed", target })
  return c.cmd === "support.add" ? c.target : null
}

const err = (json: unknown): LoadpathError => {
  const r = decodeCommand(json)
  if (Result.isSuccess(r)) throw new Error("expected a decode failure")
  return r.failure
}

const examples = (name: string) =>
  JSON.stringify(commandCatalog.find((c) => c.name === name)?.examples)

describe("decodeCommand: valid commands", () => {
  it.each(
    commandCatalog.flatMap((spec) => spec.examples.map((example) => [spec.name, example] as const)),
  )("%s example decodes and encodes back unchanged", (_, example) => {
    // The one sanctioned shorthand: a top-level geometry.query "query" is folded into "target".
    const canonical =
      example.cmd === "geometry.query" && "query" in example && example.query !== undefined
        ? { cmd: example.cmd, target: { query: example.query } }
        : example
    expect(encodeCommand(ok(example))).toEqual(canonical)
  })

  it("reads a top-level geometry.query query as the target", () => {
    const shorthand = ok({ cmd: "geometry.query", query: { kind: "hole", smallest: 2 } })
    const explicit = ok({
      cmd: "geometry.query",
      target: { query: { kind: "hole", smallest: 2 } },
    })
    expect(shorthand).toEqual(explicit)
  })

  it("rejects geometry.query with both target and query, naming the fix", () => {
    const e = err({ cmd: "geometry.query", target: "hole1", query: { kind: "hole" } })
    expect(e._tag).toBe("InvalidCommand")
    expect(e.message).toContain('give "target" or "query", not both')
    expect(e.fix).toContain('"query":{"kind":"hole"}')
  })

  it("shows the common uses of every command in its catalog examples", () => {
    expect(examples("geometry.query")).toContain('"query":{"kind":"hole"}')
    expect(examples("geometry.query")).toContain('"target":"hole1"')
    expect(examples("geometry.query")).toContain('"near":')
    expect(examples("support.add")).toContain('"query":')
    expect(examples("load.add")).toContain('"kind":"bearing"')
    expect(examples("results.render")).toContain('"field":"setup"')
  })

  it("decodes units and directions into typed values", () => {
    const c = ok({
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "1 kN",
      direction: "-Z",
    })
    expect(c).toMatchObject({
      cmd: "load.add",
      kind: "force",
      target: { name: "face.top", member: null },
      value: { value: 1000, text: "1 kN", mass: null },
      direction: { vector: [0, 0, -1], label: "-Z" },
    })
  })

  it("normalises vector directions", () => {
    const c = ok({ cmd: "load.add", kind: "gravity", value: "1 g", direction: [0, 3, -4] })
    expect(c.cmd === "load.add" && c.kind === "gravity" && c.direction.vector).toEqual([
      0, 0.6, -0.8,
    ])
  })

  it("parses name selectors with member suffixes", () => {
    expect(pick("holes.mount[*]")).toEqual({ by: "name", name: "holes.mount", member: "all" })
    expect(pick("holes.mount[2]")).toEqual({ by: "name", name: "holes.mount", member: 2 })
    expect(pick("face.+X")).toEqual({ by: "name", name: "face.+X", member: null })
  })

  it("separates mutating from read commands", () => {
    expect(isMutating(ok({ cmd: "item.remove", id: "load-1" }))).toBe(true)
    expect(isMutating(ok({ cmd: "study.check" }))).toBe(false)
  })
})

describe("decodeCommand: errors name the field and show a valid example", () => {
  it("rejects non-objects and missing cmd", () => {
    expect(err("load.add").message).toBe("A command must be a JSON object.")
    expect(err({}).message).toContain('no "cmd" field')
    expect(err({}).fix).toContain("load.add")
  })

  it("suggests the closest command name", () => {
    const e = err({ cmd: "load.ad" })
    expect(e._tag).toBe("UnknownCommand")
    expect(e.message).toBe('"load.ad" is not a Loadpath command; did you mean "load.add"?')
  })

  it("names a unit error's field and includes the command example", () => {
    const e = err({
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "5 mm",
      direction: "-Z",
    })
    expect(e._tag).toBe("InvalidCommand")
    expect(e.message).toBe(
      'Invalid load.add command: field "value": "5 mm" is a length, but a force or a mass is expected here.',
    )
    expect(e.fix).toContain('Example of a valid load.add command: {"cmd":"load.add","kind":"force"')
    expect(e.details).toEqual({ path: ["value"], reason: "UnitWrongDimension" })
  })

  it("shows the example closest to what was sent: its kind, its fields", () => {
    // study.check's first example has no expect, so it showed nothing about the field that failed.
    const check = err({
      cmd: "study.check",
      expect: { loads: [{ kind: "force", direction: "down" }] },
    })
    expect(check.fix).toContain('{"cmd":"study.check","expect":')
    const bearing = err({
      cmd: "load.add",
      kind: "bearing",
      target: "hole2",
      value: "5",
      direction: "-Z",
    })
    expect(bearing.fix).toContain(
      'Example of a valid load.add command: {"cmd":"load.add","kind":"bearing"',
    )
  })

  it("rejects bare numbers", () => {
    const e = err({ cmd: "load.add", kind: "pressure", target: "f7", value: "2" })
    expect(e.message).toContain('field "value": "2" has no unit')
    expect(e.fix).toContain('"2 MPa"')
  })

  it("answers a direction word with the axis it means, without accepting it", () => {
    const load = err({
      cmd: "load.add",
      kind: "force",
      target: "f1",
      value: "1 N",
      direction: "down",
    })
    expect(load.message).toContain('did you mean "-Z"?')
    expect(load.fix).toContain('"down" is "-Z" when Z is up')
    const gravity = err({ cmd: "load.add", kind: "gravity", value: "1 g", direction: "Up" })
    expect(gravity.message).toContain('did you mean "+Z"?')
  })

  it("answers a spelled-out unit with the value written the accepted way", () => {
    const e = err({
      cmd: "load.add",
      kind: "force",
      target: "f1",
      value: "500 newtons",
      direction: "-Z",
    })
    expect(e.fix).toContain('"500 N"')
    expect(e.fix.startsWith('Write "500 N"')).toBe(true)
    const p = err({ cmd: "load.add", kind: "pressure", target: "f1", value: "2 megapascals" })
    expect(p.fix.startsWith('Write "2 MPa"')).toBe(true)
  })

  it("rejects zero direction vectors", () => {
    const e = err({ cmd: "load.add", kind: "gravity", value: "1 g", direction: [0, 0, 0] })
    expect(e.message).toContain('field "direction": [0, 0, 0] is a zero vector')
  })

  it("catches misspelled fields with a suggestion", () => {
    const e = err({ cmd: "load.add", kind: "force", target: "f1", value: "1 N", dirction: "-Z" })
    expect(e.message).toBe(
      'Invalid load.add command: field "dirction" is not a known field; did you mean "direction"?',
    )
    expect(e.fix).toContain('"direction"')
  })

  it("reports a missing required field", () => {
    expect(err({ cmd: "load.add", kind: "force", target: "f1", value: "1 N" }).message).toBe(
      'Invalid load.add command: field "direction" is required.',
    )
  })

  it("explains an unknown load kind", () => {
    const e = err({ cmd: "load.add", kind: "forse", target: "f1" })
    expect(e.message).toContain('did you mean "force"?')
    expect(e.fix).toContain('"pressure"')
  })

  it("lists literal options with a did-you-mean", () => {
    expect(err({ cmd: "material.assign", material: "al-6061" }).message).toContain(
      'did you mean "al-6061-t6"?',
    )
    // A material named in words gets the library id it means, not all 72 ids to scan.
    const named = err({ cmd: "material.assign", material: "aluminium 6061" })
    expect(named.message).toContain('did you mean "al-6061-t6"?')
    expect(named.message).not.toContain("bronze-c65500-h04")
    expect(named.fix).toContain('{"cmd":"material.search","query":"aluminium 6061"}')
    const glued = err({ cmd: "support.add", kind: "glued", target: "f1" })
    expect(glued.message).toContain('"glued", which is not a support kind')
    expect(glued.fix).toContain('"fixed", "sliding", "pinned"')
  })

  it("explains nested selector errors with their full path", () => {
    expect(
      err({ cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", diameter: "8" } } })
        .message,
    ).toContain('field "target.query.diameter": "8" has no unit')
    expect(err({ cmd: "support.add", kind: "fixed", target: { faces: [] } }).message).toContain(
      'field "target.faces" needs at least one entry',
    )
    expect(err({ cmd: "support.add", kind: "fixed", target: 5 }).message).toContain(
      'field "target" must be a selector',
    )
    expect(err({ cmd: "support.add", kind: "fixed", target: "hole 1" }).message).toContain(
      "not a valid geometry name",
    )
  })

  it("rejects contradictory or empty commands", () => {
    expect(err({ cmd: "study.set" }).message).toContain("needs at least one of")
    expect(
      err({ cmd: "support.add", kind: "fixed", target: { query: { largest: 1, smallest: 1 } } })
        .message,
    ).toContain('either "largest" or "smallest"')
    expect(err({ cmd: "item.update", id: "load-1", patch: {} }).message).toContain("patch is empty")
    expect(err({ cmd: "item.update", id: "load-1", patch: { cmd: "x" } }).message).toContain(
      'cannot change "cmd"',
    )
  })

  it("validates item ids and mesh sizes", () => {
    expect(err({ cmd: "item.remove", id: "lod-2" }).message).toContain(
      'Item ids look like "support-1"',
    )
    expect(err({ cmd: "mesh.set", size: "fast" }).fix).toContain('"auto"')
    expect(
      err({
        cmd: "material.assign",
        custom: { name: "x", E: "69 GPa", nu: 0.6, density: "1 g/cm^3" },
      }).message,
    ).toContain('field "custom.nu"')
  })
})

const kindOf = (kind: string) => {
  const c = ok({ cmd: "geometry.query", query: { kind } })
  return c.cmd === "geometry.query" &&
    c.target !== undefined &&
    "query" in c.target &&
    !("op" in c.target.query)
    ? c.target.query.kind
    : null
}

describe("query kind aliases", () => {
  it.each([
    ["planar", "plane"],
    ["flat", "plane"],
    ["planes", "plane"],
    ["holes", "hole"],
    ["bosses", "boss"],
    ["faces", "face"],
    ["cylindrical", "cylinder"],
  ])("decodes %s as %s, so the rest of the code sees one value", (alias, kind) => {
    expect(kindOf(alias)).toBe(kind)
  })

  it("stores the canonical kind, never the alias the author wrote", () => {
    const encoded = encodeCommand(
      ok({ cmd: "support.add", kind: "fixed", target: { query: { kind: "planar" } } }),
    )
    expect(JSON.stringify(encoded)).toContain('"kind":"plane"')
  })

  it("still rejects an ambiguous word, listing the canonical kinds only", () => {
    const e = err({ cmd: "geometry.query", query: { kind: "round" } })
    expect(e.message).toContain('"hole", "boss", "face", "plane"')
    expect(e.message).not.toContain('"planar"')
  })

  it("lists only the ten canonical kinds in the JSON Schema agents read", () => {
    const enums: unknown[] = []
    const walk = (o: unknown): void => {
      if (typeof o !== "object" || o === null) return
      const node = o as Record<string, unknown>
      if (Array.isArray(node["enum"]) && node["enum"].includes("bspline")) enums.push(node["enum"])
      for (const v of Object.values(node)) walk(v)
    }
    walk(commandSpec("geometry.query").jsonSchema)
    expect(enums.length).toBeGreaterThan(0)
    for (const e of enums) expect(e).toEqual([...QUERY_KINDS])
  })
})

describe("study.new and selection.remove", () => {
  it("decode as mutating commands", () => {
    expect(isMutating(ok({ cmd: "study.new" }))).toBe(true)
    expect(isMutating(ok({ cmd: "selection.remove", name: "holes.mount" }))).toBe(true)
  })

  it("names a bad selection.remove field", () => {
    expect(err({ cmd: "selection.remove" }).message).toContain('"name" is required')
  })
})

describe("names selector", () => {
  it("takes several names, each parsed like a name selector", () => {
    expect(pick({ names: ["hole1", "holes.mount[0]"] } as unknown as string)).toEqual({
      by: "names",
      names: [
        { by: "name", name: "hole1", member: null },
        { by: "name", name: "holes.mount", member: 0 },
      ],
    })
  })

  it("rejects an empty list and a bad name with the path", () => {
    expect(err({ cmd: "support.add", kind: "fixed", target: { names: [] } })._tag).toBe(
      "InvalidCommand",
    )
    expect(
      err({ cmd: "support.add", kind: "fixed", target: { names: ["1hole"] } }).message,
    ).toContain("1hole")
  })
})

describe("study.set clears criteria with null", () => {
  it("decodes null for each criterion and keeps it when encoding", () => {
    const c = ok({ cmd: "study.set", targetSafetyFactor: null, maxDisplacement: null })
    expect(c).toEqual({ cmd: "study.set", targetSafetyFactor: null, maxDisplacement: null })
    expect(encodeCommand(c)).toEqual({
      cmd: "study.set",
      targetSafetyFactor: null,
      maxDisplacement: null,
    })
  })
})

describe("history moves and agents.pause", () => {
  it("decode steps or an entry id, not both", () => {
    expect(ok({ cmd: "history.undo", steps: 3 })).toEqual({ cmd: "history.undo", steps: 3 })
    expect(ok({ cmd: "history.redo", to: "h-4" })).toEqual({ cmd: "history.redo", to: "h-4" })
    expect(err({ cmd: "history.undo", steps: 2, to: "h-4" }).message).toMatch(/not both/)
    expect(err({ cmd: "history.undo", steps: 0 })._tag).toBe("InvalidCommand")
    expect(err({ cmd: "history.undo", to: "4" }).message).toMatch(/h-3/)
  })

  it("agents.pause is a read command: it never enters the undo history", () => {
    const c = ok({ cmd: "agents.pause", paused: true })
    expect(isMutating(c)).toBe(false)
  })

  it("study.cancel takes no fields and never enters the undo history", () => {
    expect(isMutating(ok({ cmd: "study.cancel" }))).toBe(false)
  })
})

describe("results.render stress switch", () => {
  it("takes averaged or element stress on a von Mises plot", () => {
    expect(ok({ cmd: "results.render", field: "vonMises", stress: "element" })).toMatchObject({
      stress: "element",
    })
    expect(ok({ cmd: "results.render", field: "error" })).toMatchObject({ field: "error" })
  })

  it("refuses the switch on any other field, where it would mean nothing", () => {
    expect(
      err({ cmd: "results.render", field: "displacement", stress: "element" }).message,
    ).toMatch(/stress/)
  })
})

describe("mesh presets", () => {
  it("offer coarse, auto and fine, never two names for one size", () => {
    expect(MESH_PRESETS.toSorted()).toEqual(["auto", "coarse", "fine"])
    const set = commandCatalog.find((c) => c.name === "mesh.set")
    expect(JSON.stringify(set)).not.toMatch(/medium/)
  })

  it('point an agent that sends "medium" to "auto", the same size', () => {
    const e = err({ cmd: "mesh.set", size: "medium" })
    expect(`${e.message} ${e.fix}`).toMatch(/"auto"/)
    expect(e.message).not.toMatch(/"medium", /)
  })
})
