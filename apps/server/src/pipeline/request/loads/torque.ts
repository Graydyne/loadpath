import { type LoadRequest, notBuilt } from "../types.ts"

/** docs/specs/loads-elements-results/02 builds this. */
export const TORQUE_REQUEST: LoadRequest<"torque"> = (_c, item) => notBuilt(item)
