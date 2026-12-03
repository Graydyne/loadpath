import { Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  ERROR_RETRY,
  LOADPATH_ERROR_CODES,
  LoadpathErrorSchema,
  type LoadpathErrorCode,
  type RetryDisposition,
  errorReply,
  loadpathError,
} from "../src/index"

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
  })

  it("is required on the wire shape and filled from the code", () => {
    const error = errorReply(
      loadpathError("Busy", "A run is in progress.", "Wait for it to finish."),
    )
    expect(error.retry).toBe("safe")
    const { retry: _, ...bare } = error
    expect(() => Schema.decodeUnknownSync(LoadpathErrorSchema)(bare)).toThrow()
    expect(Schema.decodeUnknownSync(LoadpathErrorSchema)(error)).toEqual(error)
    expect(() =>
      Schema.decodeUnknownSync(LoadpathErrorSchema)({ ...error, retry: "maybe" }),
    ).toThrow()
  })
})
