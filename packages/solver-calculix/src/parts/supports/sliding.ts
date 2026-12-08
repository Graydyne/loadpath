import { unit } from "../../math.ts"
import { type SupportPart, supportPartId } from "../types.ts"
import { checkDirection } from "./direction.ts"

/** Zero displacement along `normal`; free in the plane. Any orientation. */
export const SLIDING_PART: SupportPart<"sliding"> = {
  check: (support, index) => checkDirection(support.normal, index),
  part: (support, index) => {
    const rows = [unit(support.normal)]
    return { id: supportPartId(index), held: support.nodes.map((node) => ({ node, rows })) }
  },
}
