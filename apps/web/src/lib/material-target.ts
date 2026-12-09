import type { StudySnapshot } from "../protocol"

/*
 * The Material panel's "Apply to" (assemblies spec 01): which bodies a material is for, as the
 * `target` of material.assign. No body ticked is every body without its own, the command without
 * a target, exactly as an agent writes it.
 */

/** A body as the panel lists it: its handle for the command, its words for the person. */
export interface BodyChoice {
  readonly handle: string
  /** "Steel strip · Steel" (its material: own, the default's, or none). */
  readonly label: string
}

/** A body's words as a row label: "the steel strip" → "Steel strip". */
export const bodyName = (words: string): string => {
  const bare = words.replace(/^the /, "")
  return `${bare.charAt(0).toUpperCase()}${bare.slice(1)}`
}

/** The bodies to choose from: none for a single part, where a material is the whole part's. */
export function bodyChoices(snap: Pick<StudySnapshot, "geometry">): readonly BodyChoice[] {
  const g = snap.geometry
  if (g.status !== "loaded" || g.bodies.length < 2) return []
  return g.bodies.map((b) => ({
    handle: b.handle,
    label: `${bodyName(b.words)} · ${b.material?.name ?? "no material"}`,
  }))
}

/** material.assign's `target` for the ticked bodies; undefined (no target) for none. */
export function materialTarget(
  handles: readonly string[],
): string | { readonly names: readonly [string, ...string[]] } | undefined {
  const [first, ...rest] = handles
  if (first === undefined) return undefined
  return rest.length === 0 ? first : { names: [first, ...rest] }
}
