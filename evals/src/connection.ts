/*
 * How call.ts finds an external run's harness: a file in the task folder, written by the harness
 * (readable only by the user). Dependency-free, so call.ts stays runnable by any agent's shell.
 */

export const CONNECTION_FILE = ".eval-connection.json"

export interface Connection {
  readonly url: string
  readonly token: string
  readonly task: string
}

/** A field of a JSON value, or undefined when it is not an object. */
export const field = (json: unknown, key: string): unknown =>
  typeof json === "object" && json !== null ? Reflect.get(json, key) : undefined

/** A string field of a JSON value; throws naming what was read when it is missing. */
export const text = (json: unknown, key: string, what: string): string => {
  const value = field(json, key)
  if (typeof value !== "string") throw new Error(`${what} has no ${key}`)
  return value
}

/** The connection a parsed CONNECTION_FILE holds. */
export const parseConnection = (json: unknown): Connection => ({
  url: text(json, "url", CONNECTION_FILE),
  token: text(json, "token", CONNECTION_FILE),
  task: text(json, "task", CONNECTION_FILE),
})
