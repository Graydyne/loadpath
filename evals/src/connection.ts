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
