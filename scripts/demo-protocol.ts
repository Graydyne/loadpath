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

// ── Reading the files back ────────────────────────────────────────────────────────────────────
// The scripts have no dependencies, so these are plain guards: each throws naming the field it
// could not read, instead of a cast letting a mistyped steps file fail somewhere later.

/** A field of a parsed JSON value; undefined when the value is not an object. */
export const field = (json: unknown, key: string): unknown =>
  typeof json === "object" && json !== null ? Reflect.get(json, key) : undefined

const isObject = (json: unknown): json is Readonly<Record<string, unknown>> =>
  typeof json === "object" && json !== null && !Array.isArray(json)

export const refuse = (what: string): never => {
  throw new Error(`${what} is missing or of the wrong type`)
}
export const stringField = (json: unknown, key: string, what: string): string => {
  const value = field(json, key)
  return typeof value === "string" ? value : refuse(`${what}.${key}`)
}
export const numberField = (json: unknown, key: string, what: string): number => {
  const value = field(json, key)
  return typeof value === "number" && Number.isFinite(value) ? value : refuse(`${what}.${key}`)
}
/** `{ [key]: value }` when the field is there, `{}` when it is not; refuses any other type. */
export const optionalField = <K extends string, A>(
  json: unknown,
  key: K,
  what: string,
  is: (value: unknown) => value is A,
): Partial<Record<K, A>> => {
  const value = field(json, key)
  const out: Partial<Record<K, A>> = {}
  if (value === undefined) return out
  out[key] = is(value) ? value : refuse(`${what}.${key}`)
  return out
}
export const listField = <A>(
  json: unknown,
  key: string,
  what: string,
  read: (item: unknown, what: string) => A,
): A[] => {
  const value: unknown = field(json, key)
  if (!Array.isArray(value)) return refuse(`${what}.${key}`)
  return value.map((item: unknown, i) => read(item, `${what}.${key}[${i}]`))
}
export const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean"
export const isString = (value: unknown): value is string => typeof value === "string"

export const parseConnection = (json: unknown): Connection => ({
  port: numberField(json, "port", CONNECTION_FILE),
  loadpathHome: stringField(json, "loadpathHome", CONNECTION_FILE),
  tokenFile: stringField(json, "tokenFile", CONNECTION_FILE),
})

const parseStep = (json: unknown, what: string): Step => {
  const note = stringField(json, "note", what)
  const hold = optionalField(json, "holdMs", what, isNumber)
  const person = field(json, "person")
  if (person !== undefined)
    return { note, person: { click: stringField(person, "click", `${what}.person`) }, ...hold }
  const args = field(json, "args")
  return {
    note,
    tool: stringField(json, "tool", what),
    args: isObject(args) ? args : refuse(`${what}.args`),
    ...optionalField(json, "optional", what, isBoolean),
    ...hold,
  }
}

/** A steps file (scripts/demo-agent-steps.json, a tour clip). */
export const parseAgentSteps = (json: unknown, what: string): AgentSteps => {
  const prelude = field(json, "prelude")
  return {
    request: stringField(json, "request", what),
    ...optionalField(json, "seconds", what, isNumber),
    pauseMs: numberField(json, "pauseMs", what),
    ...(prelude === undefined ? {} : { prelude: listField(json, "prelude", what, parseStep) }),
    steps: listField(json, "steps", what, parseStep),
  }
}

/** One line of agent-events.jsonl. */
export const parseAgentEvent = (json: unknown): AgentEvent => {
  const what = EVENTS_FILE
  const at = numberField(json, "at", what)
  const kind = field(json, "kind")
  if (kind === "clip-start") return { at, kind }
  const id = stringField(json, "id", what)
  if (kind === "person") return { at, kind, id, click: stringField(json, "click", what) }
  if (kind !== "tool-use" && kind !== "tool-result") return refuse(`${what}.kind`)
  const input = field(json, "input")
  return {
    at,
    kind,
    id,
    tool: stringField(json, "tool", what),
    ...(input === undefined ? {} : { input }),
    ...optionalField(json, "isError", what, isBoolean),
  }
}
