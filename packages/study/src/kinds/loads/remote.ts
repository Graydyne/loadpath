import { formatPoint } from "@loadpath/contracts"
import type { LoadStudy } from "../types"

export const REMOTE_STUDY: LoadStudy<"remote"> = {
  title: "Remote Load",
  label: "Remote",
  noun: "remote force",
  short: (c, w) =>
    `Remote force ${w.force(c.value)} on ${w.at}, ${w.direction(c.direction)}, at ${formatPoint(c.point)}`,
  sentence: (c, w) =>
    `Loaded by a ${w.force(c.value)} force ${w.way}, applied at ${formatPoint(c.point)} and carried through ${w.at}.`,
  added: (c, w) => `Added remote ${w.quantity(c.value)} on ${w.at}`,
  valueWords: (c, w) => w.force(c.value),
  family: "force",
  magnitude: "force",
  // It acts at its point, off the faces: a held face it is carried through is not loaded directly.
  onFaces: false,
  scales: true,
  acts: "point",
  way: "direction",
}
