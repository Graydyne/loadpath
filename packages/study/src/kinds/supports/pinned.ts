import { Result } from "effect"
import { cylinderPoints } from "../../kinematics"
import { asCylinder, axisMembers } from "../../support-geometry"
import type { SupportStudy } from "../types"

export const PINNED_STUDY: SupportStudy = {
  title: "Fixed Hinge",
  label: "Fixed",
  noun: "pinned support",
  short: (at) => `Pinned support on ${at}`,
  sentence: (at) => `Pinned at ${at}: held in place, free to turn about the hole's axis.`,
  fits: (face) => asCylinder(face) !== null,
  holds: (target, geometry) =>
    Result.map(
      axisMembers(target, geometry, "pinned support", 'a "fixed" or "sliding" support'),
      (members) =>
        members.flatMap((m) =>
          m.faces.map((cylinder) => ({
            face: cylinder.face,
            rows: (row) =>
              cylinderPoints(cylinder).flatMap(({ p, radial }) => [
                row(p, radial),
                row(p, cylinder.axis.direction),
              ]),
          })),
        ),
    ),
  takesLoad: true,
  holdsAlongFace: false,
  setsNothing: true,
  extraIsWarning: false,
}
