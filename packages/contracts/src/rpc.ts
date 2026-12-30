import { Result, Schema } from "effect"
import { AppVersionMismatch, LoadpathErrorReplySchema } from "./errors"
import { FaceIdSchema, ItemIdSchema } from "./geometry"
import { AgentPortAuthorSchema, CommandResultSchema, SessionEventSchema } from "./results"
import { StudySnapshotSchema } from "./snapshot"
import { type TabsView, TabViewSchema, TabsViewSchema } from "./tabs"

/*
 * The JSON-RPC 2.0 protocol of `loadpath serve` (and the desktop app's server): one table of
 * methods with the schema of their params and result. The server decodes params and encodes
 * results with it; every client (the MCP bridge, the web app) encodes params and decodes results
 * with the same entries, so neither end keeps a private copy of a message shape.
 */

/** What the user has selected in the app: the picked faces and the study tree item being edited. */
export const UserSelectionSchema = Schema.Struct({
  faces: Schema.Array(FaceIdSchema),
  item: Schema.NullOr(ItemIdSchema),
}).annotate({ identifier: "UserSelection" })
export type UserSelection = typeof UserSelectionSchema.Type

export const NO_SELECTION: UserSelection = { faces: [], item: null }

/**
 * The selection in the words an agent uses for targets: every derived feature whose faces are all
 * selected by name ("hole1", "face.top"), each remaining face by id, and the item with its label.
 */
export const SelectionViewSchema = Schema.Struct({
  features: Schema.Array(Schema.String),
  faces: Schema.Array(FaceIdSchema),
  item: Schema.NullOr(Schema.Struct({ id: ItemIdSchema, label: Schema.String })),
}).annotate({ identifier: "SelectionView" })
export type SelectionView = typeof SelectionViewSchema.Type

/**
 * Unsaved changes an earlier launch left in its recovery copy: when it was written and the study
 * file it belongs to (null for a study never saved).
 */
export const RecoveryOfferSchema = Schema.Struct({
  savedAt: Schema.String,
  file: Schema.NullOr(Schema.String),
}).annotate({ identifier: "RecoveryOffer" })
export type RecoveryOffer = typeof RecoveryOfferSchema.Type

/** What the app tells the session about its viewport (RPC `viewer`). */
export const ViewerReportSchema = Schema.Struct({ cameraTouched: Schema.Boolean }).annotate({
  identifier: "ViewerReport",
})
export type ViewerReport = typeof ViewerReportSchema.Type

/**
 * A tab of a connection's own (RPC `ownTab`), so an agent's work shows in the app without touching
 * the tab the person has in front. With `script`, the tab belongs to that file: `loadpath run` of a
 * script, or a one-shot command on a study. Without, it is an ordinary empty tab.
 */
export const OwnTabSchema = Schema.Struct({
  /** Who asks: refused while the person has paused agents. */
  author: AgentPortAuthorSchema,
  script: Schema.NullOr(
    Schema.Struct({
      /** The script or study file, absolute: running it again takes its tab again. */
      file: Schema.NonEmptyString,
      /** Folders besides the file's own that the command line named to write in (`--out`). */
      writes: Schema.Array(Schema.NonEmptyString),
      sweepLimit: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ),
  /** The app was opened for this: show the tab, if the one in front holds nothing. */
  show: Schema.Boolean,
}).annotate({ identifier: "OwnTab" })
export type OwnTab = typeof OwnTabSchema.Type

export const OwnTabAnswerSchema = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), tab: TabViewSchema }),
  Schema.Struct({ ok: Schema.Literal(false), error: LoadpathErrorReplySchema }),
])
export type OwnTabAnswer = typeof OwnTabAnswerSchema.Type

const NoParams = Schema.Undefined

/**
 * The version of everything that crosses the WebSocket: the params and results of RPC_METHODS, the
 * notifications, and the commands and authors `execute` carries. Bump it by one in the change that
 * alters any of their shapes. A connector refuses an app with another number before sending it
 * anything (`hello`); versions alone never decide, so releases that change no shape still work
 * together. packages/contracts/test/rpc-protocol.test.ts keeps the fingerprint of the shapes this
 * number stands for and fails until both move together.
 */
export const RPC_PROTOCOL = 20

/**
 * What an app answers `hello` with: its Loadpath version, its RPC_PROTOCOL, and the command that
 * starts the connector of the same build (the app's Resources/cli/loadpath), null when unknown.
 * Frozen: two ends of different versions read it to learn that they differ, so its shape never
 * changes (rpc-protocol.test.ts).
 */
export const AppHelloSchema = Schema.Struct({
  version: Schema.String,
  protocol: Schema.Finite,
  connector: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AppHello" })
export type AppHello = typeof AppHelloSchema.Type

export const RPC_METHODS = {
  /** The first call on every connection: which version and protocol the app speaks. */
  hello: { params: NoParams, result: AppHelloSchema },
  /**
   * Run one command as `author`. Both stay unknown here: they are decoded where a bad one is an
   * InvalidCommand or InvalidAuthor reply with its fix, not a JSON-RPC error. The agent port
   * decodes the author with AgentPortAuthorSchema, so a client of it cannot say it is a person.
   */
  execute: {
    params: Schema.Struct({ command: Schema.Unknown, author: Schema.Unknown }),
    result: CommandResultSchema,
  },
  snapshot: { params: NoParams, result: StudySnapshotSchema },
  /** Session events follow as `event` notifications (RpcEventSchema) until unsubscribe or close. */
  subscribe: { params: NoParams, result: Schema.Struct({ subscribed: Schema.Literal(true) }) },
  unsubscribe: { params: NoParams, result: Schema.Struct({ subscribed: Schema.Literal(false) }) },
  /** The app reports the user's selection; it lasts until the next one or this socket closes. */
  select: { params: UserSelectionSchema, result: SelectionViewSchema },
  selection: { params: NoParams, result: SelectionViewSchema },
  /**
   * The app on this socket shows a viewport (sent when it connects), and, with `cameraTouched`,
   * that the user just moved its camera. view.focus leaves a camera the user moved in the last
   * few seconds where it is. Lasts until the socket closes.
   */
  viewer: {
    params: ViewerReportSchema,
    result: Schema.Struct({ viewing: Schema.Literal(true) }),
  },
  /** Unsaved changes a previous launch left behind, newer than their saved file; null if none. */
  recovery: { params: NoParams, result: Schema.NullOr(RecoveryOfferSchema) },
  /** Replace the study with the offered recovery copy; it opens with unsaved changes. */
  recoveryRestore: { params: NoParams, result: CommandResultSchema },
  /**
   * The study tabs; after subscribe, every change follows as a `tabs` notification
   * (RpcTabsSchema). The other methods act on this connection's tab: the shown one for an app
   * (a connection that sent `viewer`), else the one it last opened or switched to.
   */
  tabs: { params: NoParams, result: TabsViewSchema },
  /**
   * Open a tab for this connection behind the shown one, and work there from now on. Should the
   * person close it, this connection's commands fail rather than go to the tab they have in front.
   */
  ownTab: { params: OwnTabSchema, result: OwnTabAnswerSchema },
  /** Delete the offered recovery copies. */
  recoveryDiscard: {
    params: NoParams,
    result: Schema.Struct({ discarded: Schema.Literal(true) }),
  },
} as const

/**
 * Methods that speak for the person at the window: what they picked, that they moved the camera,
 * and their answer to the restore prompt. The agent port answers them with RPC_ERROR.personOnly.
 */
export const PERSON_ONLY_METHODS = [
  "select",
  "viewer",
  "recoveryRestore",
  "recoveryDiscard",
] as const satisfies readonly (keyof typeof RPC_METHODS)[]

export const isPersonOnlyMethod = (name: RpcMethod): boolean =>
  (PERSON_ONLY_METHODS as readonly RpcMethod[]).includes(name)

export type RpcMethods = typeof RPC_METHODS
export type RpcMethod = keyof RpcMethods
export type RpcParams<M extends RpcMethod> = RpcMethods[M]["params"]["Type"]
export type RpcResult<M extends RpcMethod> = RpcMethods[M]["result"]["Type"]

export const isRpcMethod = (name: string): name is RpcMethod => Object.hasOwn(RPC_METHODS, name)

/** JSON-RPC 2.0 error codes the server answers with. */
export const RPC_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** Loadpath's own: the method is the window's, not the agent port's. */
  personOnly: -32001,
} as const

const JsonRpc = Schema.Literal("2.0")
export const RpcIdSchema = Schema.Union([Schema.Finite, Schema.String, Schema.Null])
export type RpcId = typeof RpcIdSchema.Type

/** A request or, without an id, a notification. */
export const RpcRequestSchema = Schema.Struct({
  jsonrpc: JsonRpc,
  id: Schema.optionalKey(RpcIdSchema),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
})

export const RpcErrorSchema = Schema.Struct({
  code: Schema.Finite,
  message: Schema.String,
  data: Schema.optionalKey(Schema.Unknown),
})

/** A reply: `result` is decoded per method, with RPC_METHODS[method].result. */
export const RpcResponseSchema = Schema.Struct({
  jsonrpc: JsonRpc,
  id: RpcIdSchema,
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(RpcErrorSchema),
})

/** The server's push: one session event. */
export const RpcEventSchema = Schema.Struct({
  jsonrpc: JsonRpc,
  method: Schema.Literal("event"),
  params: SessionEventSchema,
})

/** The server's push: the tabs changed (one was opened, closed, shown, saved or ran). */
export const RpcTabsSchema = Schema.Struct({
  jsonrpc: JsonRpc,
  method: Schema.Literal("tabs"),
  params: TabsViewSchema,
})

/** A tabs notification for the wire. */
export const encodeRpcTabs = (tabs: TabsView): unknown => ({
  jsonrpc: "2.0",
  method: "tabs",
  params: Schema.encodeSync(TabsViewSchema)(tabs),
})

/** A request for `method`, its params encoded for the wire. */
export const encodeRpcRequest = <M extends RpcMethod>(
  id: number,
  method: M,
  params: RpcParams<M>,
): unknown => {
  const schema: Schema.Codec<RpcParams<M>, unknown> = RPC_METHODS[method].params
  const encoded = Schema.encodeSync(schema)(params)
  return encoded === undefined
    ? { jsonrpc: "2.0", id, method }
    : { jsonrpc: "2.0", id, method, params: encoded }
}

/**
 * A reply's result for `method`, decoded. Both ends said the same RPC_PROTOCOL in `hello`, so a
 * failure is a shape change that did not bump it: a bug.
 */
export const decodeRpcResult = <M extends RpcMethod>(
  method: M,
  result: unknown,
): Result.Result<RpcResult<M>, Schema.SchemaError> => {
  const schema: Schema.Codec<RpcResult<M>, unknown> = RPC_METHODS[method].result
  return Schema.decodeUnknownResult(schema)(result)
}

/** An event notification for the wire. */
export const encodeRpcEvent = (event: typeof SessionEventSchema.Type): unknown => ({
  jsonrpc: "2.0",
  method: "event",
  params: Schema.encodeSync(SessionEventSchema)(event),
})

/** One end of a connection: its Loadpath version and RPC_PROTOCOL. */
export interface ProtocolEnd {
  readonly version: string
  readonly protocol: number
}

const UPDATE_APP =
  "Update the Loadpath app (it installs a downloaded update when you quit and reopen it)"

/**
 * The app that answered `hello`, when `connector` may talk to it: the two speak the same
 * RPC_PROTOCOL, whatever their versions. Otherwise why not, with both versions and the fix. `app`
 * is null for an app older than the handshake, which does not know `hello`.
 */
export const acceptApp = (
  app: AppHello | null,
  connector: ProtocolEnd,
): Result.Result<AppHello, AppVersionMismatch> => {
  if (app !== null && app.protocol === connector.protocol) return Result.succeed(app)
  return Result.fail(appVersionMismatch(app, connector))
}

const appVersionMismatch = (app: AppHello | null, connector: ProtocolEnd): AppVersionMismatch => {
  const details = { app, connector }
  const restart = "then restart this MCP server."
  if (app === null)
    return new AppVersionMismatch({
      message: `The Loadpath app is older than this connector (${connector.version}, protocol ${connector.protocol}) and does not say its version.`,
      fix: `${UPDATE_APP}, or run the connector that came with the app: the \`loadpath\` command inside it (Loadpath.app/Contents/Resources/cli/loadpath on a Mac); ${restart}`,
      details,
    })
  const bundled =
    app.connector === null
      ? "the `loadpath` command inside it"
      : `\`${app.connector} mcp\` (\`${app.connector} mcp setup <client>\` registers it)`
  const run = `run the connector that came with the app: ${bundled}`
  return new AppVersionMismatch({
    message: `The Loadpath app is ${app.version} (protocol ${app.protocol}) and this connector is ${connector.version} (protocol ${connector.protocol}).`,
    fix:
      app.protocol < connector.protocol
        ? `${UPDATE_APP}, or ${run}; ${restart}`
        : `Use the newer connector: ${run}; ${restart}`,
    details,
  })
}
