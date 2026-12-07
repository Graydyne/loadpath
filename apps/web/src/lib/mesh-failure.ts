import { type MeshFailureDetails, decodeMeshFailure } from "@loadpath/contracts"
import { Option } from "effect"
import type { ExecError } from "../protocol/rpc"

/** Where a run's meshing failed, when its error says (MeshingFailed with faces); else null. */
export const meshFailureOf = (error: ExecError): MeshFailureDetails | null =>
  error.code === "MeshingFailed" && "details" in error
    ? Option.getOrNull(decodeMeshFailure(error.details))
    : null
