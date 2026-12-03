import type { StudySnapshot } from "@loadpath/contracts"
import { buildSnapshot, historySnapshot, type SnapshotParts } from "@loadpath/study"

/*
 * The mock session builds its snapshot with the same builder as the server (@loadpath/study), so
 * the two cannot drift. The mock has no study file and no external agents.
 */

export type MockSnapshotParts = Omit<SnapshotParts, "file" | "agents">

export const buildMockSnapshot = (parts: MockSnapshotParts): StudySnapshot =>
  buildSnapshot({ ...parts, file: null, agents: { paused: false, connected: [] } })

export { historySnapshot }
