import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  COMMAND_VALUE_SCHEMAS,
  RPC_METHODS,
  SessionEventSchema,
  commandSpec,
  decodeCommand,
  encodeCommand,
  mcpCategory,
} from "../src"

/* view.focus: the one command that moves the user's camera, sent by MCP, the CLI and RPC alike. */

describe("view.focus", () => {
  it("takes a spot, an item id or a selector, and encodes each back as written", () => {
    for (const target of [
      "weakest",
      "max",
      "load-1",
      "hole1",
      "face.top",
      { faces: ["f12"] },
      { query: { kind: "hole", largest: 1 } },
    ]) {
      const command = decodeCommand({ cmd: "view.focus", target })
      if (Result.isFailure(command)) throw new Error(command.failure.message)
      expect(encodeCommand(command.success)).toEqual({ cmd: "view.focus", target })
    }
  })

  it("looks straight at a target (Normal To) and goes back a view, and nothing else", () => {
    for (const ok of [
      { cmd: "view.focus", target: "hole1", look: "normal" },
      { cmd: "view.focus", view: "previous" },
    ]) {
      const command = decodeCommand(ok)
      if (Result.isFailure(command)) throw new Error(command.failure.message)
      expect(encodeCommand(command.success)).toEqual(ok)
    }
    // Normal To with no faces to look at says what is missing.
    const lookless = decodeCommand({ cmd: "view.focus", view: "top", look: "normal" })
    expect(Result.isFailure(lookless) && lookless.failure.message).toMatch(/needs a "target"/)
  })

  it("refuses a missing or nonsense target with a fix", () => {
    for (const bad of [{ cmd: "view.focus" }, { cmd: "view.focus", target: 42 }]) {
      const command = decodeCommand(bad)
      expect(Result.isFailure(command)).toBe(true)
      if (Result.isFailure(command)) expect(command.failure.fix).toBeTruthy()
    }
  })

  it("is a read-only look in the catalog, with a schema that names its spots", () => {
    const spec = commandSpec("view.focus")
    expect(spec.access).toBe("look")
    expect(mcpCategory("view.focus")).toBe("read")
    expect(JSON.stringify(spec.jsonSchema)).toContain('"weakest"')
    expect(spec.jsonSchema["required"]).toEqual(["cmd"])
  })

  it("takes a target or a standard view, never both or neither", () => {
    for (const ok of [
      { cmd: "view.focus", view: "top" },
      { cmd: "view.focus", view: "fit" },
      { cmd: "view.focus", target: "weakest" },
    ]) {
      const d = decodeCommand(ok)
      if (Result.isFailure(d)) throw new Error(d.failure.message)
      expect(encodeCommand(d.success)).toEqual(ok)
    }
    for (const bad of [
      { cmd: "view.focus" },
      { cmd: "view.focus", view: "top", target: "hole1" },
      { cmd: "view.focus", view: "+Z" },
    ])
      expect(Result.isFailure(decodeCommand(bad)), JSON.stringify(bad)).toBe(true)
    const decode = Schema.decodeUnknownSync(COMMAND_VALUE_SCHEMAS["view.focus"])
    expect(decode({ view: "top", camera: "moved" })).toEqual({ view: "top", camera: "moved" })
  })

  it("answers whether the camera moved, was held for the user, or no app is open", () => {
    const decode = Schema.decodeUnknownSync(COMMAND_VALUE_SCHEMAS["view.focus"])
    const spot = { at: [1, 2, 3], faces: ["f3"], place: "the underside of the base" }
    expect(decode({ ...spot, camera: "moved" }).camera).toBe("moved")
    expect(decode({ ...spot, camera: "held", userMovedMsAgo: 1200 }).camera).toBe("held")
    expect(decode({ ...spot, camera: "no-app" }).camera).toBe("no-app")
    expect(() => decode({ ...spot, camera: "held" })).toThrow()
  })

  it("is announced to the app as an event, and the app reports its viewer over RPC", () => {
    const event = Schema.decodeUnknownSync(SessionEventSchema)({
      type: "view.focus",
      author: { kind: "agent", name: "Claude" },
      at: [1, 2, 3],
      faces: ["f3"],
      camera: true,
    })
    expect(event.type).toBe("view.focus")
    expect(Schema.decodeUnknownSync(RPC_METHODS.viewer.params)({ cameraTouched: true })).toEqual({
      cameraTouched: true,
    })
  })
})

describe("view.set", () => {
  it("takes any of plot, deformed and animate, and encodes them back as written", () => {
    for (const command of [
      { cmd: "view.set", plot: "safetyFactor" },
      { cmd: "view.set", plot: null },
      { cmd: "view.set", deformed: true, animate: true },
      { cmd: "view.set", meshView: true, colormap: "turbo", banded: true, edges: false },
      { cmd: "view.set", probes: [], verdictDetails: true },
    ]) {
      const decoded = decodeCommand(command)
      if (Result.isFailure(decoded)) throw new Error(decoded.failure.message)
      expect(encodeCommand(decoded.success)).toEqual(command)
    }
  })

  it("refuses an empty change and an unknown plot", () => {
    for (const bad of [
      { cmd: "view.set" },
      { cmd: "view.set", plot: "stress" },
      { cmd: "view.set", probes: [[1, 2, 3]] },
      { cmd: "view.set", colormap: "jet" },
    ]) {
      expect(Result.isFailure(decodeCommand(bad))).toBe(true)
    }
  })

  it("is a session control in the catalog that answers during a run", () => {
    expect(commandSpec("view.set").access).toBe("control")
    const decode = Schema.decodeUnknownSync(COMMAND_VALUE_SCHEMAS["view.set"])
    expect(decode({ settings: { animate: true }, app: "no-app" }).app).toBe("no-app")
    const event = Schema.decodeUnknownSync(SessionEventSchema)({
      type: "view.set",
      author: { kind: "agent", name: "Claude" },
      plot: "safetyFactor",
    })
    expect(event.type).toBe("view.set")
  })
})

describe("selection.set", () => {
  it("takes view.focus's targets and answers with the faces and whether an app shows them", () => {
    for (const command of [
      { cmd: "selection.set", target: "hole1" },
      { cmd: "selection.set", target: "weakest" },
      { cmd: "selection.set", target: { query: { kind: "hole", normal: "+Z" } } },
    ]) {
      const d = decodeCommand(command)
      if (Result.isFailure(d)) throw new Error(d.failure.message)
      expect(encodeCommand(d.success)).toEqual(command)
    }
    expect(commandSpec("selection.set").access).toBe("control")
    const decode = Schema.decodeUnknownSync(COMMAND_VALUE_SCHEMAS["selection.set"])
    expect(decode({ at: [0, 0, 0], faces: ["f1"], place: "hole1", app: "shown" }).app).toBe("shown")
  })
})

describe("results.probe pin", () => {
  it("is an optional flag, and the reply says whether a marker went up", () => {
    const d = decodeCommand({ cmd: "results.probe", at: [1, 2, 3], pin: true })
    if (Result.isFailure(d)) throw new Error(d.failure.message)
    expect(d.success).toMatchObject({ pin: true })
    const event = Schema.decodeUnknownSync(SessionEventSchema)({
      type: "probe.pinned",
      author: { kind: "agent", name: "Claude" },
      at: [1, 2, 3],
    })
    expect(event.type).toBe("probe.pinned")
  })
})
