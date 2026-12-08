import type {
  Author,
  CommandJson,
  SessionEvent,
  UserSelection,
  ViewerReport,
} from "@loadpath/contracts"
import {
  DEFAULT_SWEEP_LIMIT,
  NOTHING_PRIVATE,
  type Session,
  makeSession,
} from "@loadpath/session-core"
import { Effect, Schema } from "effect"
import { type BlobDType, BlobMetaSchema, decodeBlob } from "../../protocol/blobs"
import type { ExecResult } from "../../protocol/rpc"
import { abortError } from "../blob-cache"
import type {
  ClientCapabilities,
  ConnectionStatus,
  RecoveryClient,
  SelectingClient,
  SnapshotResult,
} from "../session-client"
import { DEMO_SAMPLES, demoLayer } from "./demo-layers"

/**
 * The in-browser demo (`?mock=1`, the agent demo, the gallery): the real session core
 * (@loadpath/session-core) on in-memory services, so it answers every command with the server's
 * words, events and snapshots. Only the part (a procedural L-bracket) and its numbers (a beam
 * model) are canned; see demo-layers.ts.
 */

export interface MockOptions {
  /** Delay before each agent command, so the demo can be watched. */
  readonly agentLatencyMs?: number
  readonly runDurationMs?: number
  readonly reason?: "requested" | "server-unreachable"
  /** A session made elsewhere (tests that give the core their own services); else the demo's. */
  readonly session?: Session
}

/** The in-browser sample: it opens parts by name and fakes SolidCraft edits, but links none. */
const MOCK_CAPABILITIES: ClientCapabilities = {
  fillet: true,
  linkSolidCraft: false,
  openByName: true,
  agentDemo: true,
}

/** The demo's study folder: relative paths in commands resolve against it, in memory. */
const DEMO_FOLDER = "/demo"

/** The demo session's configuration: in memory, no recovery copies. */
export const DEMO_CONFIG = {
  workDir: DEMO_FOLDER,
  scratchDir: `${DEMO_FOLDER}/.scratch`,
  sweepLimit: DEFAULT_SWEEP_LIMIT,
  allowedRoots: [],
  samplesDir: DEMO_SAMPLES,
  recovery: null,
  // The browser holds no user files: a draft issue has nothing private to remove.
  privacy: () => NOTHING_PRIVATE,
} as const

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const decodeMeta = Schema.decodeUnknownSync(BlobMetaSchema)

export class MockSessionClient implements SelectingClient {
  readonly capabilities = MOCK_CAPABILITIES
  /** The demo is one study: no tabs. */
  readonly tabs = null
  /** Nor projects: the demo keeps nothing between page loads. */
  readonly projects = null
  private readonly session: Session
  /** The app's own connection: it reports the user's selection, as the app's socket does. */
  private readonly connection: ReturnType<Session["connect"]>
  private readonly unsubscribes = new Set<() => void>()
  private readonly agentLatencyMs: number
  private readonly reason: "requested" | "server-unreachable"

  constructor(opts: MockOptions = {}) {
    this.agentLatencyMs = opts.agentLatencyMs ?? 260
    this.reason = opts.reason ?? "requested"
    this.session =
      opts.session ??
      // oxlint-disable-next-line no-restricted-properties -- the demo's layers are in memory
      Effect.runSync(
        makeSession(DEMO_CONFIG).pipe(
          Effect.provide(demoLayer({ runDurationMs: opts.runDurationMs ?? 3600 })),
        ),
      )
    this.connection = this.session.connect()
    // The demo is always on screen: agents' view commands reach it.
    this.connection.viewer({ cameraTouched: false })
  }

  /** The demo keeps nothing between page loads, so it never offers unsaved changes. */
  readonly recovery: RecoveryClient = {
    offer: () => this.session.recovery.offer(),
    restore: () => this.session.recovery.restore(),
    discard: () => this.session.recovery.discard("offered"),
  }

  select(selection: UserSelection): void {
    this.connection.select(selection)
  }

  viewer(report: ViewerReport): void {
    this.connection.viewer(report)
  }

  async execute(command: CommandJson, author: Author): Promise<ExecResult> {
    if (author.kind === "agent" && this.agentLatencyMs > 0) await sleep(this.agentLatencyMs)
    return this.session.execute(command, author)
  }

  async snapshot(): Promise<SnapshotResult> {
    return { ok: true, snapshot: this.session.snapshot() }
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    const off = this.session.subscribe(listener)
    this.unsubscribes.add(off)
    return () => {
      this.unsubscribes.delete(off)
      off()
    }
  }

  async fetchBlob<D extends BlobDType>(id: string, dtype: D, signal?: AbortSignal) {
    if (signal?.aborted) throw abortError()
    const blob = this.session.blob(id)
    if (blob === undefined)
      throw new Error(`Blob ${id} does not exist; it belongs to an older import or run.`)
    const { data } = blob
    const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    return decodeBlob(decodeMeta(blob.meta), bytes as ArrayBuffer, dtype)
  }

  onStatus(listener: (status: ConnectionStatus) => void): () => void {
    listener({ state: "mock", reason: this.reason })
    return () => undefined
  }

  reconnect() {}

  close() {
    for (const off of this.unsubscribes) off()
    this.unsubscribes.clear()
    this.connection.close()
  }
}
