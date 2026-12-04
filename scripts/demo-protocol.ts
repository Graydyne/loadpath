// The files `record-demo.ts` (the recorder) and the agent that drives a take share in the work
// folder. The recorder writes connection.json once the app is up; the agent appends every tool
// call to agent-events.jsonl and writes `done` when it has finished. The token itself is never
// written here: only the path of the file `loadpath serve` keeps it in.
//
// A person's action (pressing Undo, say) is asked for with person-<n>.json ({"click": selector});
// the recorder clicks it in the app and answers with person-<n>.done.
export const CONNECTION_FILE = "connection.json"
export const EVENTS_FILE = "agent-events.jsonl"
export const DONE_FILE = "done"
export const personRequest = (n: number) => `person-${n}.json`
export const personDone = (n: number) => `person-${n}.done`

/** How an agent reaches the session being recorded. */
export interface Connection {
  /** `loadpath mcp --connect 127.0.0.1:<port>` */
  readonly port: number
  /** Where `loadpath serve` wrote its token (agent-token-<port>), for LOADPATH_HOME. */
  readonly loadpathHome: string
  readonly tokenFile: string
}

/**
 * One line of agent-events.jsonl; `at` is epoch ms. A call and its result share `id`.
 * "clip-start" ends the prelude: what came before it is cut from the video.
 */
export type AgentEvent =
  | {
      readonly at: number
      readonly kind: "tool-use" | "tool-result"
      readonly id: string
      readonly tool: string
      readonly input?: unknown
      readonly isError?: boolean
    }
  | { readonly at: number; readonly kind: "person"; readonly id: string; readonly click: string }
  | { readonly at: number; readonly kind: "clip-start" }

/** A tool call through the agent channel, or a person's click in the app. */
export type Step = (
  | {
      readonly note: string
      readonly tool: string
      readonly args: Readonly<Record<string, unknown>>
      /** A failure is reported and skipped instead of ending the take. */
      readonly optional?: boolean
    }
  | { readonly note: string; readonly person: { readonly click: string } }
) & {
  /** Pause after this step instead of the plan's pauseMs, to hold a view on screen. */
  readonly holdMs?: number
}

/** The reusable script of a take: the request it answers and the steps that answer it. */
export interface AgentSteps {
  readonly request: string
  /** About how long the cut should be, in seconds (the recorder's --seconds wins). */
  readonly seconds?: number
  /** Pause after each step, so each change can be seen before the next. */
  readonly pauseMs: number
  /** Steps run before the clip starts (setting the scene); cut from the video. */
  readonly prelude?: readonly Step[]
  readonly steps: readonly Step[]
}
