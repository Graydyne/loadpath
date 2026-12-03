import type { Author, CommandJson, SessionEvent } from "@loadpath/contracts"
import type { BlobArrays, BlobDType } from "../protocol/blobs"
import type { ClientError, ExecResult } from "../protocol/rpc"
import type { StudySnapshot } from "../protocol/snapshot"

/** Where the session lives, as the title bar reports it. */
export type ConnectionStatus =
  | { readonly state: "connecting"; readonly url: string }
  | { readonly state: "connected"; readonly url: string }
  /** Lost the socket; the next attempt starts at `retryAt` (epoch ms). */
  | {
      readonly state: "reconnecting"
      readonly url: string
      readonly attempt: number
      readonly retryAt: number
    }
  /** Gave up retrying quickly; still retries slowly, and `reconnect()` tries now. */
  | { readonly state: "offline"; readonly url: string; readonly reason: string }
  | { readonly state: "mock"; readonly reason: "requested" | "server-unreachable" }

export type SnapshotResult =
  | { readonly ok: true; readonly snapshot: StudySnapshot }
  | { readonly ok: false; readonly error: ClientError }

/**
 * The UI's only door to study state (docs/ARCHITECTURE.md "Core service"). Every action is a
 * command; the UI holds no study state the session does not have. Everything a client returns
 * has been decoded at its boundary.
 */
export interface SessionClient {
  readonly kind: "ws" | "mock"
  execute(command: CommandJson, author: Author): Promise<ExecResult>
  snapshot(): Promise<SnapshotResult>
  /** Session events. Returns an unsubscribe function. Survives reconnects. */
  subscribe(listener: (event: SessionEvent) => void): () => void
  /**
   * One immutable binary payload as the typed array `dtype` names. Rejects with BlobFormatError
   * if the server's meta disagrees, or with an AbortError when `signal` aborts.
   */
  fetchBlob<D extends BlobDType>(id: string, dtype: D, signal?: AbortSignal): Promise<BlobArrays[D]>
  /** Connection state changes; called immediately with the current state. */
  onStatus(listener: (status: ConnectionStatus) => void): () => void
  /** Try to reconnect now (after `offline`). No-op for the mock. */
  reconnect(): void
  close(): void
}
