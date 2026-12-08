import { scale } from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadRequest } from "../types.ts"

export const GRAVITY_REQUEST: LoadRequest<"gravity"> = (c) =>
  Result.succeed([{ kind: "gravity", accel: scale(c.direction.vector, c.value.value) }])
