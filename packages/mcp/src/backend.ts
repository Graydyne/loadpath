import {
  type LoadpathError,
  type SelectionView,
  type Send,
  type SessionEvent,
  type StudySnapshot,
} from "@loadpath/contracts"
import { type Session, sessionSend } from "@loadpath/server"
import type { Headless } from "@loadpath/text"
import { Result } from "effect"

/**
 * Where tool calls go: an in-process session (headless) or a running `loadpath serve` reached
 * over WebSocket JSON-RPC (bridged: the user watches in the app). Both speak the same command
 * layer, so every tool is written once against this interface, through `commandClient(send)`.
 */
interface BackendBase {
  /** One command, its value undecoded: the typed CommandClient decodes it. */
  readonly send: Send
  readonly snapshot: () => Promise<Result.Result<StudySnapshot, LoadpathError>>
  /** Session events (progress, applied commands). Returns the unsubscribe function. */
  readonly subscribe: (listener: (event: SessionEvent) => void) => () => void
  /** One line for the server instructions: what the agent is connected to. */
  readonly describe: () => string
  readonly close: () => Promise<void>
}

export interface HeadlessBackend extends BackendBase {
  readonly mode: "headless"
  /** Why no app shows this session: the agent is told, and tells the user. */
  readonly headless: Headless
}

/** The app is open: the user is there, and has a selection an agent may be asked about. */
export interface BridgedBackend extends BackendBase {
  readonly mode: "bridged"
  readonly selection: () => Promise<Result.Result<SelectionView, LoadpathError>>
}

export type Backend = HeadlessBackend | BridgedBackend

/** A headless backend over a session in this process. */
export const sessionBackend = (
  session: Session,
  workDir: string,
  headless: Headless,
): HeadlessBackend => ({
  mode: "headless",
  headless,
  send: sessionSend(session),
  snapshot: () => Promise.resolve(Result.succeed(session.snapshot())),
  subscribe: (listener) => session.subscribe(listener),
  describe: () =>
    `headless session in this process (study folder ${workDir}); report what you did in your answer`,
  close: () => Promise.resolve(),
})
