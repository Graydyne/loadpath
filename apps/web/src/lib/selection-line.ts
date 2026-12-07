import { formatNumber, type FaceId } from "@loadpath/contracts"
import { facesPlace } from "@loadpath/study"
import type { StudySnapshot } from "../protocol"
import { faceInfoMap, partPlaces } from "./study-view"

/*
 * One plain line saying what is selected and how big it is, as SolidWorks' status bar does:
 * engineers check the area before typing a pressure or a force ("is 500 N over this about
 * 2 MPa?"). Words for the place, never face ids.
 */

/** "Selected: the left hole in the base, 113 mm²"; null when nothing is selected. */
export function selectionLine(snap: StudySnapshot | null, faces: readonly FaceId[]): string | null {
  if (faces.length === 0 || snap === null) return null
  const places = partPlaces(snap)
  const info = faceInfoMap(snap)
  const area = faces.reduce((sum, f) => sum + (info.get(f)?.area ?? 0), 0)
  const where = places === null ? null : facesPlace(places, faces)
  // The place names a hole once for its faces, and counts what it leaves out ("and 2 more faces").
  const parts = [where, area > 0 ? `${formatNumber(area, 3)} mm²` : null].filter(
    (p): p is string => p !== null,
  )
  return `Selected: ${parts.join(", ")}`
}
