import { directionJson, selectorJson } from "../../expect-words"
import { directionWords, forceWords } from "../../intent"
import type { ExpectedLoadEntry } from "./types"

/** A total force: matched by a force, bearing or remote load (LOAD_STUDY family "force"). */
export const FORCE_EXPECTED: ExpectedLoadEntry<"force"> = {
  words: (e) =>
    `a ${forceWords(e.value)} force${e.direction === undefined ? "" : ` along ${directionWords(e.direction.vector)}`}`,
  add: (e) =>
    e.on === undefined || e.direction === undefined
      ? null
      : {
          cmd: "load.add",
          kind: "force",
          target: selectorJson(e.on),
          value: e.value.text,
          direction: directionJson(e.direction),
        },
  compared: "vector",
  on: (e) => e.on,
  direction: (e) => e.direction,
}
