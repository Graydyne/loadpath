import { Result } from "effect"
import { AXES, faceCorners } from "../../kinematics"
import type { SupportStudy } from "../types"

export const FIXED_STUDY: SupportStudy = {
  title: "Fixed Geometry",
  label: "Fixed",
  noun: "fixed support",
  short: (at) => `Fixed support on ${at}`,
  sentence: (at) => `Held fixed at ${at}.`,
  fits: () => true,
  holds: (target, geometry) =>
    Result.succeed(
      target.members
        .flatMap((m) => m.faces.flatMap((ref) => geometry.faces.get(ref.id) ?? []))
        .map((face) => ({
          face,
          rows: (row) => faceCorners(face).flatMap((p) => AXES.map((n) => row(p, n))),
        })),
    ),
  takesLoad: true,
  holdsAlongFace: true,
  setsNothing: true,
  extraIsWarning: false,
}
