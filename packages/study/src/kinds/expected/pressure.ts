import { selectorJson } from "../../expect-words"
import { quantityWords } from "../../intent"
import type { ExpectedLoadEntry } from "./types"

export const PRESSURE_EXPECTED: ExpectedLoadEntry<"pressure"> = {
  words: (e) => `a ${quantityWords(e.value)} pressure`,
  add: (e) =>
    e.on === undefined
      ? null
      : { cmd: "load.add", kind: "pressure", target: selectorJson(e.on), value: e.value.text },
  compared: "signed",
  on: (e) => e.on,
  direction: () => undefined,
}
