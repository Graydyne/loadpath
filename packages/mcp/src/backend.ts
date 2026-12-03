import type { Author, LoadpathError, SessionEvent, StudySnapshot } from "@loadpath/contracts"
import type { Session } from "@loadpath/server"
import type { BackendResult } from "./errors.ts"

/**
 * Where tool calls go: an in-process session (headless) or a running `loadpath serve` reached
 * over WebSocket JSON-RPC (bridged: the user watches in the app). Both speak the same command
 * layer, so every tool is written once against this interface.
 */
export interface Backend {
  readonly execute: (command: unknown, author: Author) => Promise<BackendResult>
  readonly snapshot: () => Promise<
    | { readonly ok: true; readonly value: StudySnapshot }
    | { readonly ok: false; readonly error: LoadpathError }
  >
  /** Session events (progress, applied commands). Returns the unsubscribe function. */
  readonly subscribe: (listener: (event: SessionEvent) => void) => () => void
  /** One line for the server instructions: what the agent is connected to. */
  readonly describe: () => string
  readonly mode: "headless" | "bridged"
  readonly close: () => Promise<void>
}

/** A headless backend over a session in this process. */
export const sessionBackend = (session: Session, workDir: string): Backend => ({
  execute: (command, author) => session.execute(command, author),
  snapshot: () => Promise.resolve({ ok: true, value: session.snapshot() }),
  subscribe: (listener) => session.subscribe(listener),
  describe: () =>
    `headless session in this process (study folder ${workDir}); nobody watches it live, so report what you did in your answer`,
  mode: "headless",
  close: () => Promise.resolve(),
})
