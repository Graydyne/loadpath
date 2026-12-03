import { Schema } from "effect"

/**
 * Every error code any Loadpath package returns. Closed on purpose: a misspelt code is a compile
 * error, and clients can switch over codes exhaustively. Adding a code means adding it here and to
 * the table in docs/ARCHITECTURE.md.
 */
export const LOADPATH_ERROR_CODES = [
  // Commands and authors (contracts decoding)
  "InvalidCommand",
  "UnknownCommand",
  "InvalidAuthor",
  // Values inside commands (contracts units, selectors, directions)
  "QuantityInvalid",
  "QuantityOutOfRange",
  "UnitMissing",
  "UnitUnknown",
  "UnitWrongDimension",
  "SelectorInvalid",
  "SelectorUnresolved",
  "DirectionInvalid",
  // Study model (study)
  "NoGeometry",
  "ItemNotFound",
  "SelectionNotFound",
  "SelectionInUse",
  "TargetNotCylindrical",
  "NothingToUndo",
  "NothingToRedo",
  "StudyFileInvalid",
  // Session (server)
  "Busy",
  "CheckFailed",
  "NoResults",
  "ResultsStale",
  "NoSafetyFactor",
  "SweepTooLarge",
  "SolidCraftUnavailable",
  "UnsupportedFormat",
  "NoStudyPath",
  "MeshFaceMissing",
  "SlidingNeedsPlane",
  "RenderFailed",
  "ReportFailed",
  "WriteFailed",
  "FileNotFound",
  "AgentsPaused",
  "NothingToCancel",
  "RunCancelled",
  // Mesher adapter (passed through by the server)
  "ToolMissing",
  "GeometryImportFailed",
  "NoSolid",
  "TessellationFailed",
  "MeshingFailed",
  "UnknownFace",
  "BadRequest",
  "HelperCrashed",
  "ImportTimeout",
  "MeshTimeout",
  "ProtocolError",
  "MesherOutputInvalid",
  // Solver adapter (passed through by the server)
  "RigidBodyMotion",
  "SolverFailed",
  "SolverTimeout",
  "ResultsUnreadable",
  // MCP layer (packages/mcp): tool arguments and the bridge to a running app
  "InvalidArguments",
  "NotASetupCommand",
  "UnknownTool",
  "UnexpectedResult",
  "AppNotRunning",
  "AppDisconnected",
  "BridgeError",
  "InternalError",
] as const

export type LoadpathErrorCode = (typeof LOADPATH_ERROR_CODES)[number]

/**
 * Whether sending the same request again can succeed. "safe": yes, unchanged (the session was
 * busy, a write or connection failed). "after-fix": only after acting on `fix`. "never": not by
 * retrying; tell the user (an agent pause, a malformed or unknown command, a bug).
 */
export const RETRY_DISPOSITIONS = ["safe", "after-fix", "never"] as const
export type RetryDisposition = (typeof RETRY_DISPOSITIONS)[number]

/** Every code's disposition. A new code without one is a compile error. */
export const ERROR_RETRY: { readonly [K in LoadpathErrorCode]: RetryDisposition } = {
  InvalidCommand: "never",
  UnknownCommand: "never",
  InvalidAuthor: "never",
  QuantityInvalid: "after-fix",
  QuantityOutOfRange: "after-fix",
  UnitMissing: "after-fix",
  UnitUnknown: "after-fix",
  UnitWrongDimension: "after-fix",
  SelectorInvalid: "after-fix",
  SelectorUnresolved: "after-fix",
  DirectionInvalid: "after-fix",
  NoGeometry: "after-fix",
  ItemNotFound: "after-fix",
  SelectionNotFound: "after-fix",
  SelectionInUse: "after-fix",
  TargetNotCylindrical: "after-fix",
  NothingToUndo: "never",
  NothingToRedo: "never",
  StudyFileInvalid: "after-fix",
  Busy: "safe",
  CheckFailed: "after-fix",
  NoResults: "after-fix",
  ResultsStale: "after-fix",
  NoSafetyFactor: "after-fix",
  SweepTooLarge: "after-fix",
  SolidCraftUnavailable: "never",
  UnsupportedFormat: "after-fix",
  NoStudyPath: "after-fix",
  MeshFaceMissing: "after-fix",
  SlidingNeedsPlane: "after-fix",
  RenderFailed: "safe",
  ReportFailed: "after-fix",
  WriteFailed: "safe",
  FileNotFound: "after-fix",
  AgentsPaused: "never",
  NothingToCancel: "never",
  RunCancelled: "never",
  ToolMissing: "never",
  GeometryImportFailed: "after-fix",
  NoSolid: "after-fix",
  TessellationFailed: "after-fix",
  MeshingFailed: "after-fix",
  UnknownFace: "after-fix",
  BadRequest: "after-fix",
  HelperCrashed: "after-fix",
  ImportTimeout: "after-fix",
  MeshTimeout: "after-fix",
  ProtocolError: "never",
  MesherOutputInvalid: "never",
  RigidBodyMotion: "after-fix",
  SolverFailed: "after-fix",
  SolverTimeout: "after-fix",
  ResultsUnreadable: "never",
  InvalidArguments: "after-fix",
  NotASetupCommand: "never",
  UnknownTool: "never",
  UnexpectedResult: "never",
  AppNotRunning: "never",
  AppDisconnected: "safe",
  BridgeError: "safe",
  InternalError: "never",
}

/**
 * Every error in Loadpath is a value with three parts: `message` says what went wrong in plain
 * words, `fix` says what to do next (written so an agent can act on it), `code` is stable and
 * machine-matchable. `details` carries structured context such as closest matches.
 */
export interface LoadpathError {
  readonly code: LoadpathErrorCode
  readonly message: string
  readonly fix: string
  readonly details?: unknown
}

/**
 * An error as it leaves Loadpath (WebSocket, MCP, CLI JSON): the error plus its code's `retry`
 * disposition. Every wire shape that carries an error uses this type, so an error that skipped
 * `errorReply` does not compile.
 */
export interface LoadpathErrorReply extends LoadpathError {
  readonly retry: RetryDisposition
}

export const errorReply = (error: LoadpathError): LoadpathErrorReply => ({
  ...error,
  retry: ERROR_RETRY[error.code],
})

export const LoadpathErrorCodeSchema = Schema.Literals(LOADPATH_ERROR_CODES).annotate({
  identifier: "LoadpathErrorCode",
})

export const LoadpathErrorSchema = Schema.Struct({
  code: LoadpathErrorCodeSchema,
  message: Schema.NonEmptyString,
  fix: Schema.NonEmptyString,
  retry: Schema.Literals(RETRY_DISPOSITIONS),
  details: Schema.optionalKey(Schema.Unknown),
}).annotate({ identifier: "LoadpathError" })

export const loadpathError = (
  code: LoadpathErrorCode,
  message: string,
  fix: string,
  details?: unknown,
): LoadpathError =>
  details === undefined ? { code, message, fix } : { code, message, fix, details }
