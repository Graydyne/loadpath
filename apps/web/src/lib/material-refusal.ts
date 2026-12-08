import {
  type MaterialField,
  StoredCustomMaterialSchema,
  impossibleMaterial,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"

/** A custom material no solid can have, said under the field it is wrong in (spec 51 M1 to M3). */
export interface FieldRefusal {
  readonly field: MaterialField
  /** The command's own message: the limit, and the slip that explains it. */
  readonly say: string
  /** The value the one fitting slip gives, typed as a command takes it; null when none fits. */
  readonly suggestion: string | null
}

/**
 * Why material.assign would refuse this draft, as the person types: the same rule and message
 * the command's schema gives. Null for a draft it would take, or one whose fields do not parse
 * yet (each field says that itself).
 */
export const materialRefusal = (draft: unknown): FieldRefusal | null => {
  const decoded = Schema.decodeUnknownResult(StoredCustomMaterialSchema)(draft)
  if (Result.isFailure(decoded)) return null
  const found = impossibleMaterial(decoded.success)
  if (found === null) return null
  const corrected = found.corrected?.[found.field]
  return {
    field: found.field,
    say: found.message,
    suggestion: typeof corrected === "string" ? corrected : null,
  }
}
