export {
  DEFAULT_SWEEP_LIMIT,
  type Listener,
  type Session,
  type SessionOptions,
  type ToolPaths,
  createSession,
} from "./session.ts"
export { type RunningServer, type ServerOptions, encodeEvent, startServer } from "./server.ts"
/** The snapshot shape is owned by @loadpath/contracts (with its schema); re-exported here. */
export {
  type FieldRef,
  type GeometrySnapshot,
  type HistorySnapshot,
  type ItemSnapshot,
  type ResultsSnapshot,
  type RunSnapshot,
  type StudySnapshot,
  StudySnapshotSchema,
  type TessellationRef,
} from "@loadpath/contracts"
export type { Blob, BlobDType, BlobMeta } from "./blobs.ts"
export type { PointProbe, RegionProbe } from "@loadpath/contracts"
/** The verdict builder every surface uses (browser-safe, from @loadpath/study). */
export { type Verdict, type VerdictInput, verdictOf } from "@loadpath/study"
