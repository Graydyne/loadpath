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
export {
  type SummaryOptions,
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
  changeText,
} from "./change.ts"
export { axisName, direction, magnitude, plural } from "./numbers.ts"
export { criteriaPhrases } from "./analysis-text.ts"
export { formatSelectionShown, formatViewFocused, formatViewSet } from "./view.ts"
export { type FeatureHandle, withHandles } from "./handles.ts"
