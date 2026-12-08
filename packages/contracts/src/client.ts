import { Result } from "effect"
import { unknownCommandError } from "./catalog"
import type { CommandJson, CommandName } from "./commands"
import type { LoadpathError } from "./errors"
import { parseWithItemNames } from "./item-names"
import type { Author } from "./results"
import { type CommandValue, decodeCommandValue } from "./values"

/*
 * The one typed way to run a command from outside the session: MCP tools, the CLI and the web
 * app. A command's value is decoded here, once, with its schema from the catalog, so its type
 * follows the command name and no caller decodes or sniffs a result shape again.
 */

/** A command named `K`, in its JSON form (what the wire, a script and an agent send). */
export type CommandInput<K extends CommandName> = CommandJson & { readonly cmd: K }

/** What a successful command `K` answers. */
export type CommandOutput<K extends CommandName> = CommandValue<K>

export interface CommandClient {
  readonly run: <K extends CommandName>(
    command: CommandInput<K>,
  ) => Promise<Result.Result<CommandOutput<K>, LoadpathError>>
}

/**
 * One command to a session, answered with its value still undecoded: a WebSocket to
 * `loadpath serve`, or a session in this process.
 */
export type Send = (
  command: CommandJson,
  author: Author,
) => Promise<Result.Result<unknown, LoadpathError>>

/** The typed client over a transport, acting as `author`. */
export const commandClient = (send: Send, author: Author): CommandClient => ({
  run: async <K extends CommandName>(command: CommandInput<K>) =>
    Result.flatMap(await send(command, author), (value) =>
      decodeCommandValue<K>(command.cmd, value),
    ),
})

const named = <K extends CommandName>(cmd: K, command: CommandJson): command is CommandInput<K> =>
  command.cmd === cmd

/**
 * A command from outside input (agent arguments, a script line, argv), checked the way the
 * session checks it, so a bad one fails with the same error and fix before anything is sent. An
 * item's name stays a name: only the session knows its items.
 */
export const parseCommand = (input: unknown): Result.Result<CommandJson, LoadpathError> =>
  parseWithItemNames(input)

/** `fields` as command `cmd`, checked like `parseCommand`. */
export const commandInput = <K extends CommandName>(
  cmd: K,
  fields: Readonly<Record<string, unknown>> = {},
): Result.Result<CommandInput<K>, LoadpathError> =>
  Result.flatMap(parseCommand({ ...fields, cmd }), (command) =>
    named(cmd, command) ? Result.succeed(command) : Result.fail(unknownCommandError(cmd)),
  )
