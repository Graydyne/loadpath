/*
 * The StudySnapshot builder lives in @loadpath/study (snapshot.ts), browser-safe, so the server
 * and any in-browser session build the same snapshot; its shape and schema live in
 * @loadpath/contracts. Re-exported here for existing importers.
 */

export type {
  FieldRef,
  GeometrySnapshot,
  HistorySnapshot,
  ItemSnapshot,
  ResultsSnapshot,
  RunSnapshot,
  RunStage,
  StudySnapshot,
  TessellationRef,
} from "@loadpath/contracts"
export { type SnapshotParts, buildSnapshot, historySnapshot } from "@loadpath/study"
