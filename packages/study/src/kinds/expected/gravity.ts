import { directionJson } from "../../expect-words"
import { directionWords, quantityWords } from "../../intent"
import type { ExpectedLoadEntry } from "./types"

/** Gravity acts on the whole part: the request names no faces for it. */
export const GRAVITY_EXPECTED: ExpectedLoadEntry<"gravity"> = {
  words: (e) =>
    `gravity of ${quantityWords(e.value)}${e.direction === undefined ? "" : ` along ${directionWords(e.direction.vector)}`}`,
  add: (e) =>
    e.direction === undefined
      ? null
      : {
          cmd: "load.add",
          kind: "gravity",
          value: e.value.text,
          direction: directionJson(e.direction),
        },
  compared: "vector",
  on: () => undefined,
  direction: (e) => e.direction,
}
