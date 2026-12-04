import { Schema } from "effect"
import { SelectorSchema } from "../selector"

/* Field schemas every command family shares. */

export const OptionalName = Schema.optionalKey(
  Schema.NonEmptyString.annotate({
    description: 'Display name shown in the study tree and report, e.g. "Bolt holes".',
  }),
)

export const target = (description: string) => SelectorSchema.annotate({ description })
