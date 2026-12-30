/*
 * The Loadpath session without its host: the command handlers, jobs, history and agents, over
 * service interfaces (services.ts). It imports nothing from Node, so the server runs it with Node
 * layers and the web demo runs the same code in the browser with in-memory ones.
 */
export {
  DEFAULT_SWEEP_LIMIT,
  type Listener,
  type Session,
  type SessionClient,
  type SessionRecovery,
  makeSession,
  sessionSend,
} from "./session.ts"
export type { AgentLimits, RecoveryClock, RecoveryConfig, SessionConfig } from "./state.ts"
export type { FollowConfig } from "./follow.ts"
export {
  type DiscardWhich,
  type RecoveryStep,
  decideRecoveryWrite,
  dropsGeometry,
} from "./recovery.ts"
export { staleError } from "./results-now.ts"
export { NOTHING_PRIVATE, type Privacy } from "./redact.ts"
export { ISSUE_FILE, MAX_URL_LENGTH } from "./diagnostics.ts"
export { CAMERA_GRACE_MS } from "./view.ts"
export {
  type Blob,
  type BlobDType,
  type BlobGroup,
  type BlobMeta,
  type BlobStore,
  Blobs,
  type TypedArray,
  createBlobStore,
} from "./blobs.ts"
export {
  type ImportedGeometry,
  type MeshInput,
  type MeshPreview,
  Mesher,
  type ExportedFile,
  type KeptArray,
  type KeptFields,
  type PackedTessellation,
  type Part,
  type PublishedResults,
  type ReadyBody,
  type ReadyStudy,
  Renderer,
  type SessionServices,
  type SolveInput,
  type Solution,
  type Solved,
  Solver,
  readyMaterials,
  readyStudy,
  sharedMaterial,
} from "./services.ts"
export {
  type Workspace,
  type ScriptSpace,
  type WorkspaceClient,
  type WorkspaceOptions,
  makeWorkspace,
  tabTitle,
  workspaceOf,
} from "./workspace.ts"
export type { Parked } from "./park.ts"
export type { AutosaveConfig } from "./autosave.ts"
export type { Life } from "./life.ts"
export { type Library, type LibraryConfig, makeLibrary, matchesQuery } from "./projects/library.ts"
export { cleanName } from "./projects/names.ts"
export type { Thumbnails } from "./projects/thumbnails.ts"
export type { AppHost } from "./app-host.ts"
