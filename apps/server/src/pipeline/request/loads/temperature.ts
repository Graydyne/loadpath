import { Result } from "effect"
import type { LoadRequest } from "../types.ts"

/*
 * A uniform temperature is no force on faces: it becomes the request's temperature field
 * (request.ts `uniformTemperature`), so it adds no solver load here (docs/specs/study-types/06).
 */
export const TEMPERATURE_REQUEST: LoadRequest<"temperature"> = () => Result.succeed([])
