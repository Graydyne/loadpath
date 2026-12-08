import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { DisplacementSchema, RotationSchema } from "../../quantities"
import { OptionalName, RemotePointSchema, supportOrLoadTarget } from "../shared"

/** docs/specs/loads-elements-results/04-remote-moment-and-rigid.md */
const Hold = Schema.Union([Schema.Literals(["fixed", "free"]), DisplacementSchema])
const Turn = Schema.Union([Schema.Literals(["fixed", "free"]), RotationSchema])

export const RemoteSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("remote"),
  target: supportOrLoadTarget("Faces joined to the point."),
  point: RemotePointSchema,
  x: Schema.optionalKey(Hold),
  y: Schema.optionalKey(Hold),
  z: Schema.optionalKey(Hold),
  rx: Schema.optionalKey(Turn),
  ry: Schema.optionalKey(Turn),
  rz: Schema.optionalKey(Turn),
  name: OptionalName,
}).check(
  Schema.makeFilter(
    (c) =>
      [c.x, c.y, c.z, c.rx, c.ry, c.rz].some((h) => h !== undefined && h !== "free") ||
      "Hold or move at least one direction of the point.",
  ),
)

export const REMOTE_SUPPORT_KIND = kindEntry({
  schema: RemoteSupportSchema,
  available: false,
  noun: "a support at a remote point",
  when: "Faces joined rigidly to a point that is held or moved (a shaft centre, a hinge axis).",
  examples: [
    {
      cmd: "support.add",
      kind: "remote",
      target: "hole1",
      point: { at: "hole1" },
      x: "fixed",
      y: "fixed",
      z: "fixed",
    },
  ],
})
