import type { Vec3 } from "../../types.ts"
import { type SupportPart, supportPartId } from "../types.ts"

const ALL: readonly Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

/** All displacement components zero. */
export const FIXED_PART: SupportPart<"fixed"> = {
  check: () => undefined,
  part: (support, index) => ({
    id: supportPartId(index),
    held: support.nodes.map((node) => ({ node, rows: ALL })),
  }),
}
