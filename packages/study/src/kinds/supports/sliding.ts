import { Result } from "effect"
import { faceCorners } from "../../kinematics"
import { asPlane, planeGroups } from "../../support-geometry"
import type { SupportStudy } from "../types"

export const SLIDING_STUDY: SupportStudy = {
  title: "Roller/Slider",
  label: "Roller/Slider",
  noun: "sliding support",
  short: (at) => `Sliding support on ${at}`,
  sentence: (at) =>
    `Held on a sliding support at ${at}: no motion through it, free to slide along it.`,
  fits: (face) => asPlane(face) !== null,
  holds: (target, geometry) =>
    Result.map(planeGroups(target, geometry), (groups) =>
      groups.flatMap((g) =>
        g.faces.map((plane) => ({
          face: plane.face,
          rows: (row) => faceCorners(plane.face).map((p) => row(p, plane.normal)),
        })),
      ),
    ),
  // A load on a face that can slide still moves it along the face.
  takesLoad: false,
  holdsAlongFace: false,
  setsNothing: true,
  // A sliding support often models a symmetry plane or a face resting on something.
  extraIsWarning: true,
}
