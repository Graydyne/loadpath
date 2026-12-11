import { Schema, SchemaGetter, Struct } from "effect"

/*
 * Every error in Loadpath is a value with three parts: `message` says what went wrong in plain
 * words, `fix` says what to do next (written so an agent can act on it), and `_tag` is the stable,
 * machine-matchable code. `details` carries structured context such as closest matches.
 *
 * One Schema.TaggedError class per code, so Effect code recovers with `catchTag` and a misspelt
 * code is a compile error. The set is closed: adding a code means adding a class here, its entry
 * in LOADPATH_ERRORS and ERROR_RETRY (both exhaustive), and the table in docs/ARCHITECTURE.md.
 */

const ErrorFields = {
  message: Schema.String,
  fix: Schema.String,
  details: Schema.optionalKey(Schema.Unknown),
}

// Commands and authors (contracts decoding)
export class InvalidCommand extends Schema.TaggedError<InvalidCommand>()(
  "InvalidCommand",
  ErrorFields,
) {}
export class UnknownCommand extends Schema.TaggedError<UnknownCommand>()(
  "UnknownCommand",
  ErrorFields,
) {}
export class InvalidAuthor extends Schema.TaggedError<InvalidAuthor>()(
  "InvalidAuthor",
  ErrorFields,
) {}
// Values inside commands (contracts units, selectors, directions)
export class QuantityInvalid extends Schema.TaggedError<QuantityInvalid>()(
  "QuantityInvalid",
  ErrorFields,
) {}
export class QuantityOutOfRange extends Schema.TaggedError<QuantityOutOfRange>()(
  "QuantityOutOfRange",
  ErrorFields,
) {}
export class UnitMissing extends Schema.TaggedError<UnitMissing>()("UnitMissing", ErrorFields) {}
export class UnitUnknown extends Schema.TaggedError<UnitUnknown>()("UnitUnknown", ErrorFields) {}
export class UnitWrongDimension extends Schema.TaggedError<UnitWrongDimension>()(
  "UnitWrongDimension",
  ErrorFields,
) {}
export class SelectorInvalid extends Schema.TaggedError<SelectorInvalid>()(
  "SelectorInvalid",
  ErrorFields,
) {}
export class SelectorUnresolved extends Schema.TaggedError<SelectorUnresolved>()(
  "SelectorUnresolved",
  ErrorFields,
) {}
export class DirectionInvalid extends Schema.TaggedError<DirectionInvalid>()(
  "DirectionInvalid",
  ErrorFields,
) {}
// Study model (study)
export class NoGeometry extends Schema.TaggedError<NoGeometry>()("NoGeometry", ErrorFields) {}
export class ItemNotFound extends Schema.TaggedError<ItemNotFound>()("ItemNotFound", ErrorFields) {}
export class MarkupNotFound extends Schema.TaggedError<MarkupNotFound>()(
  "MarkupNotFound",
  ErrorFields,
) {}
export class SelectionNotFound extends Schema.TaggedError<SelectionNotFound>()(
  "SelectionNotFound",
  ErrorFields,
) {}
export class SelectionInUse extends Schema.TaggedError<SelectionInUse>()(
  "SelectionInUse",
  ErrorFields,
) {}
export class TargetNotCylindrical extends Schema.TaggedError<TargetNotCylindrical>()(
  "TargetNotCylindrical",
  ErrorFields,
) {}
export class BearingAlongAxis extends Schema.TaggedError<BearingAlongAxis>()(
  "BearingAlongAxis",
  ErrorFields,
) {}
export class BearingFacesMissLoad extends Schema.TaggedError<BearingFacesMissLoad>()(
  "BearingFacesMissLoad",
  ErrorFields,
) {}
export class DirectionNotPlanar extends Schema.TaggedError<DirectionNotPlanar>()(
  "DirectionNotPlanar",
  ErrorFields,
) {}
export class DirectionNoAxis extends Schema.TaggedError<DirectionNoAxis>()(
  "DirectionNoAxis",
  ErrorFields,
) {}
export class NothingToUndo extends Schema.TaggedError<NothingToUndo>()(
  "NothingToUndo",
  ErrorFields,
) {}
export class NothingToRedo extends Schema.TaggedError<NothingToRedo>()(
  "NothingToRedo",
  ErrorFields,
) {}
export class StudyFileInvalid extends Schema.TaggedError<StudyFileInvalid>()(
  "StudyFileInvalid",
  ErrorFields,
) {}
/** A company standards file (loadpath.standards.json) that does not parse or decode. */
export class StandardsFileInvalid extends Schema.TaggedError<StandardsFileInvalid>()(
  "StandardsFileInvalid",
  ErrorFields,
) {}
// Session (server)
export class Busy extends Schema.TaggedError<Busy>()("Busy", ErrorFields) {}
export class CheckFailed extends Schema.TaggedError<CheckFailed>()("CheckFailed", ErrorFields) {}
export class NoResults extends Schema.TaggedError<NoResults>()("NoResults", ErrorFields) {}
export class ResultsStale extends Schema.TaggedError<ResultsStale>()("ResultsStale", ErrorFields) {}
export class NoSafetyFactor extends Schema.TaggedError<NoSafetyFactor>()(
  "NoSafetyFactor",
  ErrorFields,
) {}
/** The study's analysis type has no solver in this build yet (wave 0 stubs). */
export class AnalysisNotAvailable extends Schema.TaggedError<AnalysisNotAvailable>()(
  "AnalysisNotAvailable",
  ErrorFields,
) {}
// Kinds and codes declared ahead of their builds (docs/specs/*/00): each feature lane raises its
// own code; none adds one to this file.
/** A kind of item this build cannot apply or solve yet (one per load, fixture, connection, connector, thermal, shell and beam kind declared ahead of its build). */
export class KindNotAvailable extends Schema.TaggedError<KindNotAvailable>()(
  "KindNotAvailable",
  ErrorFields,
) {}
/** A torque or spin with no axis given, on faces that have none of their own. */
export class NoAxis extends Schema.TaggedError<NoAxis>()("NoAxis", ErrorFields) {}
/** A remote point asked to carry a moment or turn through faces whose nodes lie on one line. */
export class RemoteNoRotation extends Schema.TaggedError<RemoteNoRotation>()(
  "RemoteNoRotation",
  ErrorFields,
) {}
/** A fixture in chosen directions that leaves every direction free. */
export class ComponentsNothingHeld extends Schema.TaggedError<ComponentsNothingHeld>()(
  "ComponentsNothingHeld",
  ErrorFields,
) {}
/** A symmetry fixture on faces that are not one flat plane. */
export class SymmetryNotPlanar extends Schema.TaggedError<SymmetryNotPlanar>()(
  "SymmetryNotPlanar",
  ErrorFields,
) {}
/** A symmetry plane that does not cut the part. */
export class SymmetryMissesPart extends Schema.TaggedError<SymmetryMissesPart>()(
  "SymmetryMissesPart",
  ErrorFields,
) {}
/** A symmetry fixture on faces that are not where the part was cut. */
export class SymmetryNotOnBoundary extends Schema.TaggedError<SymmetryNotOnBoundary>()(
  "SymmetryNotOnBoundary",
  ErrorFields,
) {}
/** An elastic support on faces with no area to spread it over. */
export class ElasticNoNormal extends Schema.TaggedError<ElasticNoNormal>()(
  "ElasticNoNormal",
  ErrorFields,
) {}
/** Shell faces with no thickness. */
export class ShellThicknessMissing extends Schema.TaggedError<ShellThicknessMissing>()(
  "ShellThicknessMissing",
  ErrorFields,
) {}
/** A shell asked for where no wall is thin enough to be one. */
export class ShellNotThin extends Schema.TaggedError<ShellNotThin>()("ShellNotThin", ErrorFields) {}
/** The sheet's mid-surface could not be found. */
export class MidSurfaceFailed extends Schema.TaggedError<MidSurfaceFailed>()(
  "MidSurfaceFailed",
  ErrorFields,
) {}
/** A beam section whose dimensions are impossible. */
export class BeamSectionInvalid extends Schema.TaggedError<BeamSectionInvalid>()(
  "BeamSectionInvalid",
  ErrorFields,
) {}
/** A beam's up direction lies along the member. */
export class BeamNoOrientation extends Schema.TaggedError<BeamNoOrientation>()(
  "BeamNoOrientation",
  ErrorFields,
) {}
/** A results path along edges that branch. */
export class PathNotChain extends Schema.TaggedError<PathNotChain>()("PathNotChain", ErrorFields) {}
/** Two bodies share volume and no fit or bond explains it. */
export class BodiesOverlap extends Schema.TaggedError<BodiesOverlap>()(
  "BodiesOverlap",
  ErrorFields,
) {}
/** A connection between sides that neither touch nor come within reach. */
export class NoInterface extends Schema.TaggedError<NoInterface>()("NoInterface", ErrorFields) {}
/** A bonded pair whose tie leaves faces unconnected. */
export class TieIncomplete extends Schema.TaggedError<TieIncomplete>()(
  "TieIncomplete",
  ErrorFields,
) {}
/** The contact solve stopped without converging. */
export class ContactNotConverged extends Schema.TaggedError<ContactNotConverged>()(
  "ContactNotConverged",
  ErrorFields,
) {}
/** Friction cannot hold the load and nothing else does. */
export class ContactSlips extends Schema.TaggedError<ContactSlips>()("ContactSlips", ErrorFields) {}
/** A nonlinear (plastic or large-deformation) solve stopped before the whole load was applied. */
export class LoadNotReached extends Schema.TaggedError<LoadNotReached>()(
  "LoadNotReached",
  ErrorFields,
) {}
/** A bolt or pin through holes that do not share an axis. */
export class HolesNotCoaxial extends Schema.TaggedError<HolesNotCoaxial>()(
  "HolesNotCoaxial",
  ErrorFields,
) {}
/** A connector's faces are already held by a support or tie. */
export class ConnectorOnSupportedFace extends Schema.TaggedError<ConnectorOnSupportedFace>()(
  "ConnectorOnSupportedFace",
  ErrorFields,
) {}
export class SweepTooLarge extends Schema.TaggedError<SweepTooLarge>()(
  "SweepTooLarge",
  ErrorFields,
) {}
export class MeshStudyUnavailable extends Schema.TaggedError<MeshStudyUnavailable>()(
  "MeshStudyUnavailable",
  ErrorFields,
) {}
export class SolidCraftUnavailable extends Schema.TaggedError<SolidCraftUnavailable>()(
  "SolidCraftUnavailable",
  ErrorFields,
) {}
export class UnsupportedFormat extends Schema.TaggedError<UnsupportedFormat>()(
  "UnsupportedFormat",
  ErrorFields,
) {}
export class NoStudyPath extends Schema.TaggedError<NoStudyPath>()("NoStudyPath", ErrorFields) {}
/** No recovery copy to restore, or restoring it would replace a part with no part. */
export class RecoveryRefused extends Schema.TaggedError<RecoveryRefused>()(
  "RecoveryRefused",
  ErrorFields,
) {}
export class MeshFaceMissing extends Schema.TaggedError<MeshFaceMissing>()(
  "MeshFaceMissing",
  ErrorFields,
) {}
export class SlidingNeedsPlane extends Schema.TaggedError<SlidingNeedsPlane>()(
  "SlidingNeedsPlane",
  ErrorFields,
) {}
/** A patch whose outline leaves its face (over an edge or a hole in it). */
export class PatchOffFace extends Schema.TaggedError<PatchOffFace>()("PatchOffFace", ErrorFields) {}
/** A patch whose `on` is not exactly one flat face. */
export class PatchNeedsFlatFace extends Schema.TaggedError<PatchNeedsFlatFace>()(
  "PatchNeedsFlatFace",
  ErrorFields,
) {}
export class RenderFailed extends Schema.TaggedError<RenderFailed>()("RenderFailed", ErrorFields) {}
export class ReportFailed extends Schema.TaggedError<ReportFailed>()("ReportFailed", ErrorFields) {}
export class WriteFailed extends Schema.TaggedError<WriteFailed>()("WriteFailed", ErrorFields) {}
export class FileNotFound extends Schema.TaggedError<FileNotFound>()("FileNotFound", ErrorFields) {}
export class AgentsPaused extends Schema.TaggedError<AgentsPaused>()("AgentsPaused", ErrorFields) {}
export class NothingToCancel extends Schema.TaggedError<NothingToCancel>()(
  "NothingToCancel",
  ErrorFields,
) {}
/** A command sent to a session after its tab closed (or its host stopped). */
export class SessionEnded extends Schema.TaggedError<SessionEnded>()("SessionEnded", ErrorFields) {}
// Study tabs (session-core workspace)
export class NoTabs extends Schema.TaggedError<NoTabs>()("NoTabs", ErrorFields) {}
export class TabNotFound extends Schema.TaggedError<TabNotFound>()("TabNotFound", ErrorFields) {}
export class TabUnsaved extends Schema.TaggedError<TabUnsaved>()("TabUnsaved", ErrorFields) {}
export class NothingToReopen extends Schema.TaggedError<NothingToReopen>()(
  "NothingToReopen",
  ErrorFields,
) {}
/** app.update where the app does not update itself, or restart with nothing downloaded. */
export class NoUpdate extends Schema.TaggedError<NoUpdate>()("NoUpdate", ErrorFields) {}
/** proposal.accept on a proposal that no longer fits the setup, or is no longer waiting. */
export class ProposalStale extends Schema.TaggedError<ProposalStale>()(
  "ProposalStale",
  ErrorFields,
) {}
export class RunCancelled extends Schema.TaggedError<RunCancelled>()("RunCancelled", ErrorFields) {}
export class PathOutsideStudy extends Schema.TaggedError<PathOutsideStudy>()(
  "PathOutsideStudy",
  ErrorFields,
) {}
// Mesher adapter (passed through by the server)
export class ToolMissing extends Schema.TaggedError<ToolMissing>()("ToolMissing", ErrorFields) {}
export class GeometryImportFailed extends Schema.TaggedError<GeometryImportFailed>()(
  "GeometryImportFailed",
  ErrorFields,
) {}
export class NoSolid extends Schema.TaggedError<NoSolid>()("NoSolid", ErrorFields) {}
export class TessellationFailed extends Schema.TaggedError<TessellationFailed>()(
  "TessellationFailed",
  ErrorFields,
) {}
export class MeshingFailed extends Schema.TaggedError<MeshingFailed>()(
  "MeshingFailed",
  ErrorFields,
) {}
export class HealFailed extends Schema.TaggedError<HealFailed>()("HealFailed", ErrorFields) {}
export class UnknownFace extends Schema.TaggedError<UnknownFace>()("UnknownFace", ErrorFields) {}
export class BadRequest extends Schema.TaggedError<BadRequest>()("BadRequest", ErrorFields) {}
export class HelperCrashed extends Schema.TaggedError<HelperCrashed>()(
  "HelperCrashed",
  ErrorFields,
) {}
export class ImportTimeout extends Schema.TaggedError<ImportTimeout>()(
  "ImportTimeout",
  ErrorFields,
) {}
export class MeshTimeout extends Schema.TaggedError<MeshTimeout>()("MeshTimeout", ErrorFields) {}
/** The mesh asked for would not fit in memory: refused before meshing, or stopped by its element cap. */
export class MeshTooLarge extends Schema.TaggedError<MeshTooLarge>()("MeshTooLarge", ErrorFields) {}
/** A mesher or solver process held more memory than its cap allows, so it was stopped. */
export class OutOfMemory extends Schema.TaggedError<OutOfMemory>()("OutOfMemory", ErrorFields) {}
export class ProtocolError extends Schema.TaggedError<ProtocolError>()(
  "ProtocolError",
  ErrorFields,
) {}
export class MesherOutputInvalid extends Schema.TaggedError<MesherOutputInvalid>()(
  "MesherOutputInvalid",
  ErrorFields,
) {}
// Solver adapter (passed through by the server)
export class RigidBodyMotion extends Schema.TaggedError<RigidBodyMotion>()(
  "RigidBodyMotion",
  ErrorFields,
) {}
export class SolverFailed extends Schema.TaggedError<SolverFailed>()("SolverFailed", ErrorFields) {}
export class SolverTimeout extends Schema.TaggedError<SolverTimeout>()(
  "SolverTimeout",
  ErrorFields,
) {}
export class ResultsUnreadable extends Schema.TaggedError<ResultsUnreadable>()(
  "ResultsUnreadable",
  ErrorFields,
) {}
// MCP layer (packages/mcp): tool arguments and the bridge to a running app
export class InvalidArguments extends Schema.TaggedError<InvalidArguments>()(
  "InvalidArguments",
  ErrorFields,
) {}
export class NotASetupCommand extends Schema.TaggedError<NotASetupCommand>()(
  "NotASetupCommand",
  ErrorFields,
) {}
export class UnknownTool extends Schema.TaggedError<UnknownTool>()("UnknownTool", ErrorFields) {}
export class UnexpectedResult extends Schema.TaggedError<UnexpectedResult>()(
  "UnexpectedResult",
  ErrorFields,
) {}
export class AppNotRunning extends Schema.TaggedError<AppNotRunning>()(
  "AppNotRunning",
  ErrorFields,
) {}
export class AppDisconnected extends Schema.TaggedError<AppDisconnected>()(
  "AppDisconnected",
  ErrorFields,
) {}
/** A Loadpath app listens on the port, but neither its token file nor its socket has the token. */
export class AgentTokenMissing extends Schema.TaggedError<AgentTokenMissing>()(
  "AgentTokenMissing",
  ErrorFields,
) {}
/** The app speaks another RPC protocol than this connector (rpc.ts RPC_PROTOCOL): refused before any call. */
export class AppVersionMismatch extends Schema.TaggedError<AppVersionMismatch>()(
  "AppVersionMismatch",
  ErrorFields,
) {}
export class BridgeError extends Schema.TaggedError<BridgeError>()("BridgeError", ErrorFields) {}
export class InternalError extends Schema.TaggedError<InternalError>()(
  "InternalError",
  ErrorFields,
) {}
// CLI (apps/cli): its own arguments and the files it reads
export class Usage extends Schema.TaggedError<Usage>()("Usage", ErrorFields) {}
export class ScriptInvalid extends Schema.TaggedError<ScriptInvalid>()(
  "ScriptInvalid",
  ErrorFields,
) {}
export class PortInUse extends Schema.TaggedError<PortInUse>()("PortInUse", ErrorFields) {}
export class ClientConfigUnreadable extends Schema.TaggedError<ClientConfigUnreadable>()(
  "ClientConfigUnreadable",
  ErrorFields,
) {}

/** Every error class by its code. */
export const LOADPATH_ERRORS = {
  InvalidCommand,
  UnknownCommand,
  InvalidAuthor,
  QuantityInvalid,
  QuantityOutOfRange,
  UnitMissing,
  UnitUnknown,
  UnitWrongDimension,
  SelectorInvalid,
  SelectorUnresolved,
  DirectionInvalid,
  NoGeometry,
  ItemNotFound,
  MarkupNotFound,
  SelectionNotFound,
  SelectionInUse,
  TargetNotCylindrical,
  BearingAlongAxis,
  BearingFacesMissLoad,
  DirectionNotPlanar,
  DirectionNoAxis,
  NothingToUndo,
  NothingToRedo,
  StudyFileInvalid,
  StandardsFileInvalid,
  Busy,
  CheckFailed,
  NoResults,
  ResultsStale,
  NoSafetyFactor,
  AnalysisNotAvailable,
  KindNotAvailable,
  NoAxis,
  RemoteNoRotation,
  ComponentsNothingHeld,
  SymmetryNotPlanar,
  SymmetryMissesPart,
  SymmetryNotOnBoundary,
  ElasticNoNormal,
  ShellThicknessMissing,
  ShellNotThin,
  MidSurfaceFailed,
  BeamSectionInvalid,
  BeamNoOrientation,
  PathNotChain,
  BodiesOverlap,
  NoInterface,
  TieIncomplete,
  ContactNotConverged,
  ContactSlips,
  LoadNotReached,
  HolesNotCoaxial,
  ConnectorOnSupportedFace,
  SweepTooLarge,
  MeshStudyUnavailable,
  SolidCraftUnavailable,
  UnsupportedFormat,
  NoStudyPath,
  RecoveryRefused,
  MeshFaceMissing,
  SlidingNeedsPlane,
  PatchOffFace,
  PatchNeedsFlatFace,
  RenderFailed,
  ReportFailed,
  WriteFailed,
  FileNotFound,
  AgentsPaused,
  NothingToCancel,
  SessionEnded,
  NoTabs,
  TabNotFound,
  TabUnsaved,
  NothingToReopen,
  NoUpdate,
  ProposalStale,
  RunCancelled,
  PathOutsideStudy,
  ToolMissing,
  GeometryImportFailed,
  NoSolid,
  TessellationFailed,
  MeshingFailed,
  HealFailed,
  UnknownFace,
  BadRequest,
  HelperCrashed,
  ImportTimeout,
  MeshTimeout,
  MeshTooLarge,
  OutOfMemory,
  ProtocolError,
  MesherOutputInvalid,
  RigidBodyMotion,
  SolverFailed,
  SolverTimeout,
  ResultsUnreadable,
  InvalidArguments,
  NotASetupCommand,
  UnknownTool,
  UnexpectedResult,
  AppNotRunning,
  AppDisconnected,
  AgentTokenMissing,
  AppVersionMismatch,
  BridgeError,
  InternalError,
  Usage,
  ScriptInvalid,
  PortInUse,
  ClientConfigUnreadable,
} as const

type ErrorClasses = typeof LOADPATH_ERRORS
export type LoadpathErrorCode = keyof ErrorClasses
/** The error with code `C`. */
export type LoadpathErrorOf<C extends LoadpathErrorCode> = InstanceType<ErrorClasses[C]>
/** Any Loadpath error: the union of every class. */
export type LoadpathError = { [C in LoadpathErrorCode]: LoadpathErrorOf<C> }[LoadpathErrorCode]

// Each class's tag is its key: LOADPATH_ERRORS cannot file a class under another code.
LOADPATH_ERRORS satisfies {
  readonly [C in LoadpathErrorCode]: new (...args: never) => { readonly _tag: C }
}

export const LOADPATH_ERROR_CODES: readonly LoadpathErrorCode[] = Struct.keys(LOADPATH_ERRORS)

/**
 * Whether sending the same request again can succeed. "safe": yes, unchanged (the session was
 * busy, a write or connection failed). "after-fix": only after acting on `fix`. "never": not by
 * retrying; tell the user (an agent pause, a malformed or unknown command, a bug).
 */
export const RETRY_DISPOSITIONS = ["safe", "after-fix", "never"] as const
export type RetryDisposition = (typeof RETRY_DISPOSITIONS)[number]

/** Every code's disposition, keyed by `_tag`. A new code without one is a compile error. */
export const ERROR_RETRY: { readonly [C in LoadpathErrorCode]: RetryDisposition } = {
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
  MarkupNotFound: "after-fix",
  SelectionNotFound: "after-fix",
  SelectionInUse: "after-fix",
  TargetNotCylindrical: "after-fix",
  BearingAlongAxis: "after-fix",
  BearingFacesMissLoad: "after-fix",
  DirectionNotPlanar: "after-fix",
  DirectionNoAxis: "after-fix",
  NothingToUndo: "never",
  NothingToRedo: "never",
  StudyFileInvalid: "after-fix",
  StandardsFileInvalid: "after-fix",
  Busy: "safe",
  CheckFailed: "after-fix",
  NoResults: "after-fix",
  ResultsStale: "after-fix",
  NoSafetyFactor: "after-fix",
  AnalysisNotAvailable: "never",
  KindNotAvailable: "never",
  NoAxis: "after-fix",
  RemoteNoRotation: "after-fix",
  ComponentsNothingHeld: "after-fix",
  SymmetryNotPlanar: "after-fix",
  SymmetryMissesPart: "after-fix",
  SymmetryNotOnBoundary: "after-fix",
  ElasticNoNormal: "after-fix",
  ShellThicknessMissing: "after-fix",
  ShellNotThin: "after-fix",
  MidSurfaceFailed: "after-fix",
  BeamSectionInvalid: "after-fix",
  BeamNoOrientation: "after-fix",
  PathNotChain: "after-fix",
  BodiesOverlap: "after-fix",
  NoInterface: "after-fix",
  TieIncomplete: "after-fix",
  ContactNotConverged: "after-fix",
  ContactSlips: "after-fix",
  LoadNotReached: "after-fix",
  HolesNotCoaxial: "after-fix",
  ConnectorOnSupportedFace: "after-fix",
  SweepTooLarge: "after-fix",
  MeshStudyUnavailable: "after-fix",
  SolidCraftUnavailable: "never",
  UnsupportedFormat: "after-fix",
  NoStudyPath: "after-fix",
  RecoveryRefused: "never",
  MeshFaceMissing: "after-fix",
  SlidingNeedsPlane: "after-fix",
  PatchOffFace: "after-fix",
  PatchNeedsFlatFace: "after-fix",
  RenderFailed: "safe",
  ReportFailed: "after-fix",
  WriteFailed: "safe",
  FileNotFound: "after-fix",
  AgentsPaused: "never",
  NothingToCancel: "never",
  SessionEnded: "never",
  NoTabs: "never",
  TabNotFound: "after-fix",
  TabUnsaved: "after-fix",
  NothingToReopen: "never",
  NoUpdate: "never",
  ProposalStale: "never",
  RunCancelled: "never",
  PathOutsideStudy: "after-fix",
  ToolMissing: "never",
  GeometryImportFailed: "after-fix",
  NoSolid: "after-fix",
  TessellationFailed: "after-fix",
  MeshingFailed: "after-fix",
  HealFailed: "after-fix",
  UnknownFace: "after-fix",
  BadRequest: "after-fix",
  HelperCrashed: "after-fix",
  ImportTimeout: "after-fix",
  MeshTimeout: "after-fix",
  MeshTooLarge: "after-fix",
  OutOfMemory: "after-fix",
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
  AgentTokenMissing: "after-fix",
  AppVersionMismatch: "after-fix",
  BridgeError: "safe",
  InternalError: "never",
  Usage: "after-fix",
  ScriptInvalid: "after-fix",
  PortInUse: "after-fix",
  ClientConfigUnreadable: "after-fix",
}

/** Each class, read as the maker of its own code's errors: what `loadpathError` indexes by code. */
const ERROR_MAKERS: {
  readonly [C in LoadpathErrorCode]: new (fields: {
    readonly message: string
    readonly fix: string
    readonly details?: unknown
  }) => LoadpathErrorOf<C>
} = LOADPATH_ERRORS

/** The error with `code`: a thin factory over the classes, for call sites that pick the code. */
export const loadpathError = <C extends LoadpathErrorCode>(
  code: C,
  message: string,
  fix: string,
  details?: unknown,
): LoadpathErrorOf<C> => {
  const ErrorClass = ERROR_MAKERS[code]
  return new ErrorClass(details === undefined ? { message, fix } : { message, fix, details })
}

const ERROR_CLASSES: readonly (abstract new (...args: never) => unknown)[] =
  Object.values(LOADPATH_ERRORS)

export const isLoadpathError = (u: unknown): u is LoadpathError =>
  ERROR_CLASSES.some((ErrorClass) => u instanceof ErrorClass)

/** The same error with `message` replaced (e.g. prefixed with where it happened). */
export const withMessage = <C extends LoadpathErrorCode>(
  error: LoadpathErrorOf<C> & { readonly _tag: C },
  message: string,
): LoadpathErrorOf<C> => loadpathError(error._tag, message, error.fix, error.details)

export const LoadpathErrorCodeSchema = Schema.Literals(LOADPATH_ERROR_CODES).annotate({
  identifier: "LoadpathErrorCode",
})

/*
 * The wire form, for schemas of wire messages that carry an error. Key order (code, message, fix, details, retry) is the order every surface has
 * always sent, so the JSON bytes are unchanged.
 */
export const LoadpathErrorReplyJsonSchema = Schema.Struct({
  code: LoadpathErrorCodeSchema,
  message: Schema.NonEmptyString,
  fix: Schema.NonEmptyString,
  details: Schema.optionalKey(Schema.Unknown),
  retry: Schema.Literals(RETRY_DISPOSITIONS),
}).annotate({ identifier: "LoadpathErrorReplyJson" })
const LoadpathErrorReplyJson = LoadpathErrorReplyJsonSchema

/**
 * An error as it leaves Loadpath (WebSocket, MCP, CLI JSON): the error plus its code's `retry`
 * disposition. Its Type is the error class; its Encoded side is the JSON object. Decoding ignores
 * the sent `retry`: it follows from the code.
 */
export const LoadpathErrorReplySchema = LoadpathErrorReplyJson.pipe(
  Schema.decodeTo(Schema.declare(isLoadpathError, { identifier: "LoadpathError" }), {
    decode: SchemaGetter.transform((reply: typeof LoadpathErrorReplyJson.Type): LoadpathError =>
      errorFromReply(reply),
    ),
    encode: SchemaGetter.transform((error: LoadpathError): typeof LoadpathErrorReplyJson.Type => ({
      code: error._tag,
      message: error.message,
      fix: error.fix,
      ...(error.details === undefined ? {} : { details: error.details }),
      retry: ERROR_RETRY[error._tag],
    })),
  }),
).annotate({ identifier: "LoadpathErrorReply" })

/**
 * The wire type. Every wire shape that carries an error uses it, so an error that skipped
 * `errorReply` does not compile.
 */
export type LoadpathErrorReply = typeof LoadpathErrorReplySchema.Encoded

/** Encode an error for the wire: `{code, message, fix, details?, retry}`. */
export const errorReply = (error: LoadpathError): LoadpathErrorReply =>
  Schema.encodeSync(LoadpathErrorReplySchema)(error)

/** An error reply back as its class: a client reading a session answer it already decoded. */
export const errorFromReply = (reply: LoadpathErrorReply): LoadpathError =>
  loadpathError(reply.code, reply.message, reply.fix, reply.details)
