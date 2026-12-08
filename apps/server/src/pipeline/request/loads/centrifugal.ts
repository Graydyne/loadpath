import { type LoadRequest, notBuilt } from "../types.ts"

/** docs/specs/loads-elements-results/03 builds this. */
export const CENTRIFUGAL_REQUEST: LoadRequest<"centrifugal"> = (_c, item) => notBuilt(item)
