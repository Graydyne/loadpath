import type {
  Author,
  CommandJson,
  RecoveryOffer,
  SessionEvent,
  TabsView,
  UserSelection,
  ViewerReport,
} from "@loadpath/contracts"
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
 * What a client's session can do beyond the commands every session runs. The UI offers an action
 * only where its capability is true, so nothing is offered that would do nothing.
 */
export interface ClientCapabilities {
  /** Re-import the linked SolidCraft part with a fillet added (a singular spot's "Add a fillet"). */
  readonly fillet: boolean
  /** Follow a live SolidCraft part ("Link SolidCraft"). */
  readonly linkSolidCraft: boolean
  /** Import a part by its file name alone: the session has no disk to find a path on. */
  readonly openByName: boolean
  /** Play the scripted agent session. */
  readonly agentDemo: boolean
}

/**
 * Unsaved changes an earlier launch left behind (the restore prompt). A session that keeps no
 * recovery copies, like the in-browser demo, never offers any.
 */
export interface RecoveryClient {
  /** The newest copy newer than its study file, or null (also when the server cannot be asked). */
  offer(): Promise<RecoveryOffer | null>
  /** Replace the study with it; the study then has unsaved changes. */
  restore(): Promise<ExecResult>
  /** Delete the offered copies. */
  discard(): Promise<void>
}

/**
 * The session's study tabs, where it has them (the desktop app, `loadpath serve`). Tabs are opened,
 * switched and closed with the tab.* commands through `execute`, as agents do; this only reads.
 */
export interface TabsClient {
  /** The tabs now, or null when the server cannot be asked. */
  view(): Promise<TabsView | null>
  /** Every change to the tabs, by anyone. Returns an unsubscribe function. Survives reconnects. */
  subscribe(listener: (tabs: TabsView) => void): () => void
}

/**
 * The projects library's pictures, where the session keeps projects (the desktop app, `loadpath
 * serve --projects`). Listing, opening and renaming are the project.* commands through `execute`.
 */
export interface ProjectsClient {
  /** A picture project.list named (`<key>-dark.png`); rejects when it is gone or `signal` aborts. */
  picture(file: string, signal?: AbortSignal): Promise<Blob>
}

/**
 * The UI's only door to study state (docs/ARCHITECTURE.md "Core service"). Every action is a
 * command; the UI holds no study state the session does not have. Everything a client returns
 * has been decoded at its boundary.
 */
export interface SessionClient {
  readonly capabilities: ClientCapabilities
  readonly recovery: RecoveryClient
  /** Study tabs; null for a session of one study (the in-browser demo). */
  readonly tabs: TabsClient | null
  /** Project pictures; null for a session without projects (the in-browser demo). */
  readonly projects: ProjectsClient | null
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

/**
 * A session client that can also tell the session what the user has selected (the picked faces,
 * the tree item being edited), so an agent bridged to it can resolve "this hole". The selection is
 * not part of the study; the mock has no agents to tell and ignores it.
 */
export interface SelectingClient extends SessionClient {
  select(selection: UserSelection): void
  /**
   * Tell the session this app shows a viewport (`cameraTouched: false`) or that the user just
   * moved its camera, so an agent's view.focus leaves the camera to them for a few seconds.
   */
  viewer(report: ViewerReport): void
}
