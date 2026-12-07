import { describe, expect, it } from "@effect/vitest"
import type { SessionEvent } from "@loadpath/contracts"
import { Effect, FileSystem, Layer, Path } from "effect"
import {
  Blobs,
  Mesher,
  Renderer,
  type SessionServices,
  makeSession,
  NOTHING_PRIVATE,
} from "../src/index.ts"
import { stubSolver } from "./memory.ts"
import { CAMERA_GRACE_MS, createViewers } from "../src/view.ts"

/*
 * Who may move the user's camera. An app reports that it shows a viewport and when its user moves
 * the camera; view.focus moves it only when nobody touched it for a few seconds, and answers
 * without moving anything when no app is open.
 */

describe("viewers", () => {
  it("has no app until one reports a viewport, and none after it closes", () => {
    const v = createViewers()
    expect(v.camera(0).kind).toBe("no-app")
    v.report(1, { cameraTouched: false }, 0)
    expect(v.camera(0).kind).toBe("free")
    v.drop(1)
    expect(v.camera(0).kind).toBe("no-app")
  })

  it("holds the camera for a few seconds after the user moves it, then frees it", () => {
    const v = createViewers()
    v.report(1, { cameraTouched: false }, 0)
    v.report(1, { cameraTouched: true }, 10_000)
    expect(v.camera(11_200)).toEqual({ kind: "held", userMovedMsAgo: 1200 })
    expect(v.camera(10_000 + CAMERA_GRACE_MS).kind).toBe("free")
    // Reporting the viewport again (a reconnect) does not forget the last touch.
    v.report(1, { cameraTouched: false }, 10_500)
    expect(v.camera(11_000).kind).toBe("held")
  })

  it("holds while any user's hand is on any app's camera", () => {
    const v = createViewers()
    v.report(1, { cameraTouched: false }, 0)
    v.report(2, { cameraTouched: true }, 5000)
    expect(v.camera(6000).kind).toBe("held")
    v.drop(2)
    expect(v.camera(6000).kind).toBe("free")
  })
})

const unused = (what: string) => () => Effect.die(new Error(`${what} is not part of this test`))

const services: Layer.Layer<SessionServices> = Layer.mergeAll(
  Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
  Path.layer,
  Blobs.layer,
  Layer.succeed(Mesher, { importPart: unused("importing"), healPart: unused("healing") }),
  stubSolver(),
  Layer.succeed(Renderer, {
    setup: () => {
      throw new Error("drawing is not part of this test")
    },
  }),
)

const newSession = makeSession({
  workDir: "/study",
  scratchDir: "/scratch",
  sweepLimit: 25,
  allowedRoots: [],
  samplesDir: "/no-samples",
  recovery: null,
  privacy: () => NOTHING_PRIVATE,
})

const claude = { kind: "agent", name: "Claude" } as const

describe("view commands on a session", () => {
  it.effect("answer no-app, and tell no one, while no app shows the session", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      const events: SessionEvent[] = []
      session.subscribe((e) => {
        if (e.type.startsWith("view.")) events.push(e)
      })
      const agent = session.connect()
      const set = yield* Effect.promise(() =>
        agent.execute({ cmd: "view.set", plot: "safetyFactor", animate: true }, claude),
      )
      expect(set).toMatchObject({
        ok: true,
        value: { settings: { plot: "safetyFactor", animate: true }, app: "no-app" },
      })
      expect(events).toEqual([])
    }).pipe(Effect.provide(services)),
  )

  it.effect("tell the app how to draw once it reports a viewport", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      const events: SessionEvent[] = []
      session.subscribe((e) => {
        if (e.type.startsWith("view.")) events.push(e)
      })
      session.connect().viewer({ cameraTouched: false })
      const set = yield* Effect.promise(() =>
        session.connect().execute({ cmd: "view.set", deformed: true, animate: true }, claude),
      )
      expect(set).toMatchObject({ ok: true, value: { app: "shown" } })
      expect(events).toEqual([{ type: "view.set", author: claude, deformed: true, animate: true }])
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuse to show the weakest spot before a run, with the fix to run", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      const r = yield* Effect.promise(() =>
        session.execute({ cmd: "view.focus", target: "weakest" }, claude),
      )
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.code).toBe("NoResults")
    }).pipe(Effect.provide(services)),
  )

  it.effect("turn the app to a standard view, unless the user is moving the camera", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      const events: SessionEvent[] = []
      session.subscribe((e) => {
        if (e.type.startsWith("view.")) events.push(e)
      })
      const turn = () =>
        Effect.promise(() => session.execute({ cmd: "view.focus", view: "top" }, claude))
      expect(yield* turn()).toMatchObject({ ok: true, value: { view: "top", camera: "no-app" } })
      const app = session.connect()
      app.viewer({ cameraTouched: false })
      expect(yield* turn()).toMatchObject({ ok: true, value: { view: "top", camera: "moved" } })
      app.viewer({ cameraTouched: true })
      expect(yield* turn()).toMatchObject({ ok: true, value: { view: "top", camera: "held" } })
      expect(events).toEqual([
        { type: "view.turn", author: claude, view: "top", camera: true },
        { type: "view.turn", author: claude, view: "top", camera: false },
      ])
      // Previous View is a turn like any other: the app steps back through its own views.
      expect(
        yield* Effect.promise(() =>
          session.execute({ cmd: "view.focus", view: "previous" }, claude),
        ),
      ).toMatchObject({ ok: true, value: { view: "previous", camera: "held" } })
    }).pipe(Effect.provide(services)),
  )

  it.effect("pass every display setting to the app as given", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      const events: SessionEvent[] = []
      session.subscribe((e) => {
        if (e.type === "view.set") events.push(e)
      })
      session.connect().viewer({ cameraTouched: false })
      const settings = {
        meshView: true,
        colormap: "turbo",
        banded: true,
        edges: false,
        probes: [],
        verdictDetails: true,
      } as const
      yield* Effect.promise(() => session.execute({ cmd: "view.set", ...settings }, claude))
      expect(events).toEqual([{ type: "view.set", author: claude, ...settings }])
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuse to select faces with no part, with the fix to import one", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      session.connect().viewer({ cameraTouched: false })
      const r = yield* Effect.promise(() =>
        session.execute({ cmd: "selection.set", target: "hole1" }, claude),
      )
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.code).toBe("NoGeometry")
    }).pipe(Effect.provide(services)),
  )
})
