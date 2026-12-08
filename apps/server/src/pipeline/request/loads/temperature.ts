import { type LoadRequest, notBuilt } from "../types.ts"

/** docs/specs/study-types/06 builds this. */
export const TEMPERATURE_REQUEST: LoadRequest<"temperature"> = (_c, item) => notBuilt(item)
