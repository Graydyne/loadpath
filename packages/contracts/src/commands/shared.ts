import { Schema } from "effect"
import { SelectorSchema, TargetSelectorSchema } from "../selector"

/* Field schemas every command family shares. */

export const OptionalName = Schema.optionalKey(
  Schema.NonEmptyString.annotate({
    description: 'Display name shown in the study tree and report, e.g. "Bolt holes".',
  }),
)

export const target = (description: string) => SelectorSchema.annotate({ description })

/** A support's or load's target: any selector, or a patch on part of one flat face. */
export const supportOrLoadTarget = (description: string) =>
  TargetSelectorSchema.annotate({ description })
