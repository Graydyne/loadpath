import { formatDirection } from "@loadpath/contracts"
import type { LoadStudy } from "../types"

export const GRAVITY_STUDY: LoadStudy<"gravity"> = {
  title: "Gravity",
  label: "Gravity",
  noun: "gravity load",
  short: (c, w) => `Gravity ${w.quantity(c.value)}, ${formatDirection(c.direction)}`,
  sentence: (c, w) =>
    `Gravity of ${w.quantity(c.value)} along ${w.vector(c.direction.vector)} on ${w.at}.`,
  added: (c, w) => `Added gravity ${w.quantity(c.value)}, ${formatDirection(c.direction)}`,
  valueWords: (c, w) => w.quantity(c.value),
  family: "gravity",
  magnitude: "acceleration",
  onFaces: false,
  scales: true,
  acts: "body",
  way: "direction",
}
