import { Effect, Result, Schema, SchemaGetter, SchemaIssue } from "effect"
import type { LoadpathError } from "./errors"

/**
 * A codec whose decoding can fail with a LoadpathError. The error's message, fix and code travel
 * inside the schema issue so `decodeOrError` can surface them unchanged. The encoded side is
 * `from` (what JSON Schema describes); the decoded side is the domain type `T`.
 */
export const parsedCodec = <From extends Schema.Codec<unknown, unknown>, T>(
  from: From,
  options: {
    readonly identifier: string
    readonly is: (u: unknown) => u is T
    readonly parse: (encoded: From["Type"]) => Result.Result<T, LoadpathError>
    readonly format: (t: T) => From["Type"]
  },
) =>
  from.pipe(
    Schema.decodeTo(Schema.declare(options.is, { identifier: options.identifier }), {
      decode: SchemaGetter.transformEffect((encoded: From["Type"]) =>
        Result.match(options.parse(encoded), {
          onSuccess: (value) => Effect.succeed(value),
          onFailure: (error) => Effect.fail(issueFromError(error, encoded)),
        }),
      ),
      encode: SchemaGetter.transform(options.format),
    }),
  )

/** A string-encoded {@link parsedCodec} with a description and examples for JSON Schema. */
export const stringCodec = <T>(options: {
  readonly identifier: string
  readonly description: string
  readonly examples: readonly [string, ...string[]]
  readonly is: (u: unknown) => u is T
  readonly parse: (s: string) => Result.Result<T, LoadpathError>
  readonly format: (t: T) => string
}) =>
  parsedCodec(
    Schema.String.annotate({ description: options.description, examples: options.examples }),
    options,
  )

export const issueFromError = (error: LoadpathError, input: unknown): SchemaIssue.Issue =>
  new SchemaIssue.InvalidValue({ message: error.message, fix: error.fix, code: error.code }, input)

export const isRecord = (u: unknown): u is Readonly<Record<string, unknown>> =>
  typeof u === "object" && u !== null && !Array.isArray(u)

/** Decoded-side guard for objects carrying a given key; enough for `Schema.declare`. */
export const hasKey =
  <T>(key: string) =>
  (u: unknown): u is T =>
    isRecord(u) && key in u
