import { Result, Schema } from "effect"
import { FaceIdSchema, ItemIdSchema } from "./geometry"
import { CommandResultSchema, SessionEventSchema } from "./results"
import { StudySnapshotSchema } from "./snapshot"
import { type TabsView, TabsViewSchema } from "./tabs"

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

const NoParams = Schema.Undefined

export const RPC_METHODS = {
  /**
   * Run one command as `author`. Both stay unknown here: the session decodes them, so a bad
   * command is an InvalidCommand reply with its fix, not a JSON-RPC error.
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
  /** Delete the offered recovery copies. */
  recoveryDiscard: {
    params: NoParams,
    result: Schema.Struct({ discarded: Schema.Literal(true) }),
  },
} as const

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

/** A reply's result for `method`, decoded; a mismatch means the two ends run different versions. */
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
