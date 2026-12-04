import { type CommandName, type FaceId, commandSpec } from "@loadpath/contracts"
import { type PartPlaces, facesPlace } from "@loadpath/study"

/**
 * "adding a fixture on the underside of the base", "showing you the front hole in the base",
 * "reading the results". Every place goes through the session's namer (`facesPlace`), so no
 * geometry name, selector or face id reaches the cursor; "looking at" and "probing" take the
 * place as their object.
 */
export function agentPhrase(
  cmd: CommandName,
  faces: readonly FaceId[],
  places: PartPlaces | null,
  place?: string,
): string {
  // The catalog says what each command is doing, so no command id ever reaches the screen.
  const verb = commandSpec(cmd).doing
  // The session's words for the place win: they are the verdict's.
  if (place !== undefined) return `${verb} ${place}`
  const object = verb === "looking at" || verb === "probing" || verb === "showing you"
  if (faces.length === 0) return object && verb !== "probing" ? `${verb} the part` : verb
  const where =
    places === null
      ? faces.length === 1
        ? "a face"
        : `${faces.length} faces`
      : facesPlace(places, faces)
  return object ? `${verb} ${where}` : `${verb} on ${where}`
}
