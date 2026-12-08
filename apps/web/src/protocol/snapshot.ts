import type { StudySnapshot } from "@loadpath/contracts"

/*
 * The snapshot schema lives in @loadpath/contracts (the server builds its type from it); the
 * browser decodes every snapshot with it. Below are the narrower views the UI uses.
 */
export {
  StudySnapshotSchema,
  type HistorySnapshot,
  type ItemSnapshot,
  type ProposalSnapshot,
  type StudySnapshot,
  type TessellationRef,
} from "@loadpath/contracts"

export type ResultFields = NonNullable<NonNullable<StudySnapshot["results"]>["fields"]>
export type ResultSkinRef = NonNullable<NonNullable<StudySnapshot["results"]>["skin"]>
