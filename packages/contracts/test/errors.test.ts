import { Effect, Result, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  Busy,
  ERROR_RETRY,
  LOADPATH_ERROR_CODES,
  LoadpathErrorReplyJsonSchema,
  LoadpathErrorReplySchema,
  type LoadpathError,
  type LoadpathErrorCode,
  type RetryDisposition,
  errorFromReply,
  errorReply,
  loadpathError,
} from "../src/index"

// The wire JSON every surface sent before errors were classes: {...error, retry}.
const legacyReply = (code: LoadpathErrorCode, message: string, fix: string, details?: unknown) =>
  details === undefined
    ? { code, message, fix, retry: ERROR_RETRY[code] }
    : { code, message, fix, details, retry: ERROR_RETRY[code] }

describe("retry disposition", () => {
  it("maps every error code, and nothing else", () => {
    expect(Object.keys(ERROR_RETRY).toSorted()).toEqual([...LOADPATH_ERROR_CODES].toSorted())
    expectTypeOf(ERROR_RETRY).toEqualTypeOf<{
      readonly [K in LoadpathErrorCode]: RetryDisposition
    }>()
  })

  it("says safe for a busy session, after-fix for bad input, never for a pause", () => {
    expect(ERROR_RETRY.Busy).toBe("safe")
    expect(ERROR_RETRY.BadRequest).toBe("after-fix")
    expect(ERROR_RETRY.RigidBodyMotion).toBe("after-fix")
    expect(ERROR_RETRY.MeshingFailed).toBe("after-fix")
    expect(ERROR_RETRY.AgentsPaused).toBe("never")
    expect(ERROR_RETRY.InvalidCommand).toBe("never")
    expect(ERROR_RETRY.NothingToCancel).toBe("never")
    expect(ERROR_RETRY.Usage).toBe("after-fix")
  })

  it("is required on the wire shape and filled from the code", () => {
    const error = errorReply(
      loadpathError("Busy", "A run is in progress.", "Wait for it to finish."),
    )
    expect(error.retry).toBe("safe")
    const { retry: _, ...bare } = error
    const decode = Schema.decodeUnknownSync(LoadpathErrorReplyJsonSchema)
    expect(() => decode(bare)).toThrow()
    expect(decode(error)).toEqual(error)
    expect(() => decode({ ...error, retry: "maybe" })).toThrow()
  })
})

describe("error classes", () => {
  it("one tagged class per code: the factory returns an instance tagged with the code", () => {
    for (const code of LOADPATH_ERROR_CODES) {
      const error = loadpathError(code, "What went wrong.", "What to do.")
      expect(error._tag).toBe(code)
      expect(error).toBeInstanceOf(Error)
    }
    expectTypeOf(loadpathError("Busy", "m", "f")).toEqualTypeOf<Busy>()
  })

  it("recovers by tag in Effect code", async () => {
    const failing: Effect.Effect<string, LoadpathError> = Effect.fail(
      new Busy({ message: "A run is in progress.", fix: "Wait." }),
    )
    const recovered = await Effect.runPromise(
      failing.pipe(Effect.catchTag("Busy", (e) => Effect.succeed(`busy: ${e.fix}`))),
    )
    expect(recovered).toBe("busy: Wait.")
  })

  it("encodes every code to byte-identical wire JSON and decodes it back to the same class", () => {
    for (const code of LOADPATH_ERROR_CODES) {
      for (const details of [undefined, { path: ["kind"], suggestions: ["force"] }]) {
        const error = loadpathError(code, `${code} happened.`, "Do the thing.", details)
        const reply = errorReply(error)
        expect(JSON.stringify(reply)).toBe(
          JSON.stringify(legacyReply(code, `${code} happened.`, "Do the thing.", details)),
        )
        const back = Schema.decodeUnknownResult(LoadpathErrorReplySchema)(
          JSON.parse(JSON.stringify(reply)),
        )
        expect(Result.isSuccess(back)).toBe(true)
        if (Result.isFailure(back)) continue
        expect(back.success).toBeInstanceOf(error.constructor)
        expect(back.success._tag).toBe(code)
        expect(back.success.message).toBe(error.message)
        expect(back.success.fix).toBe(error.fix)
        expect(back.success.details).toEqual(details)
        expect(Schema.encodeSync(LoadpathErrorReplySchema)(back.success)).toEqual(reply)
        expect(errorFromReply(reply)).toEqual(back.success)
      }
    }
  })

  it("refuses a reply with an unknown code", () => {
    const reply = { code: "Oops", message: "m", fix: "f", retry: "never" }
    expect(Result.isFailure(Schema.decodeUnknownResult(LoadpathErrorReplySchema)(reply))).toBe(true)
  })
})
