/*
 * Human text for agents and terminals: pure functions from contracts values to lines, shared by
 * the MCP server and the CLI so both say the same thing the same way.
 */
export {
  authorText,
  formatChecked,
  formatError,
  formatImported,
  formatProblems,
  formatQuery,
  formatRematch,
  formatSnapshot,
  geometryText,
  problemLine,
} from "./study.ts"
export { formatDesign } from "./candidates.ts"
export { formatMaterialsFound } from "./materials.ts"
export { formatProposal, waitingSentence } from "./proposal.ts"
export { formatProjectMade, formatProjects } from "./projects.ts"
export { formatTabs } from "./tabs.ts"
export { formatUpdate } from "./update.ts"
export {
  type SummaryOptions,
  comparedLine,
  formatComparison,
  formatProbe,
  formatSummary,
  formatSweep,
  verdictLine,
  verdictWord,
} from "./results.ts"
export {
  type ChangeFact,
  type CriterionEdit,
  type FieldEdit,
  type ItemWords,
  type TypeEdit,
  changeText,
} from "./change.ts"
export { type KnownIds, type PlainText, plainText, rawIdsIn } from "./plain.ts"
export { axisName, direction, magnitude, plural } from "./numbers.ts"
export { listWords } from "./list-words.ts"
export { criteriaPhrases } from "./analysis-text.ts"
export { formatSelectionShown, formatViewFocused, formatViewSet } from "./view.ts"
export { formatListed } from "./list.ts"
export { formatIssueDraft } from "./issue.ts"
export { formatMarkupChanged, formatMarkups } from "./markups.ts"
export { type FeatureHandle, withHandles } from "./handles.ts"
export {
  type MeshStudyFinding,
  formatMeshStudy,
  leadQuantity,
  meshBandSentence,
  meshQuantityMessage,
  type MeshStudyTable,
  meshStudyTable,
  meshUnavailableMessage,
  meshValuesText,
} from "./mesh-study.ts"
export { formatFollow } from "./follow.ts"
export { type Headless, ranHeadless, workingHeadless } from "./headless.ts"
