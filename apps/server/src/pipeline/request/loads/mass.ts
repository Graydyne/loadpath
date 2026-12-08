import { type LoadRequest, notBuilt } from "../types.ts"

/** docs/specs/loads-elements-results/05 builds this. */
export const MASS_REQUEST: LoadRequest<"mass"> = (_c, item) => notBuilt(item)
