import { join, resolve } from "node:path"
import { APP_COMMAND_ENV, APP_RESOURCES_ENV } from "@loadpath/packaging/cli-launcher"
import { type ToolLookup, nodeLookup } from "@loadpath/tools"

/*
 * How this CLI was started, read once at the edge. From a source checkout, Node runs
 * bin/loadpath.js. Inside the desktop app, the app's launcher (Resources/cli/loadpath, written by
 * packaging/src/cli-launcher.ts) runs the bundled CLI with the app's own runtime and says so in
 * two variables: where the app's resources are (its tools and samples) and the command it was
 * started as (the `loadpath` link on PATH, or the launcher itself), which survives app updates.
 */

export type Install =
  | { readonly kind: "source"; readonly node: string; readonly script: string }
  | { readonly kind: "app"; readonly resources: string; readonly command: string }

/** A program and the arguments that start this CLI, before any of its own arguments. */
export interface SelfCommand {
  readonly command: string
  readonly args: readonly string[]
}

const given = (env: Readonly<Record<string, string | undefined>>, name: string): string | null => {
  const value = env[name]
  return value === undefined || value === "" ? null : value
}

/**
 * The app's launcher sets both variables; anything else is a source run, by `node` and the
 * checkout's bin/loadpath.js. A relative command (`./loadpath`) is made absolute here.
 */
export const installOf = (
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
  source: { readonly node: string; readonly script: string },
): Install => {
  const resources = given(env, APP_RESOURCES_ENV)
  const command = given(env, APP_COMMAND_ENV)
  return resources !== null && command !== null
    ? { kind: "app", resources: resolve(cwd, resources), command: resolve(cwd, command) }
    : { kind: "source", ...source }
}

/** The checkout's script, for a source run; inside the app's bundle it names nothing used. */
const SOURCE_SCRIPT = join(import.meta.dirname, "..", "bin", "loadpath.js")

/** This process's install, from its environment. */
export const thisInstall = (): Install =>
  installOf(process.env, process.cwd(), { node: process.execPath, script: SOURCE_SCRIPT })

/** The command that starts this same CLI again (what `mcp setup` registers). */
export const selfCommand = (install: Install): SelfCommand =>
  install.kind === "app"
    ? { command: install.command, args: [] }
    : { command: install.node, args: [install.script] }

/** That command as one line to type; parts with spaces are quoted. */
export const selfCommandLine = (install: Install): string => {
  const { command, args } = selfCommand(install)
  return [command, ...args]
    .map((part) => (part.includes(" ") ? JSON.stringify(part) : part))
    .join(" ")
}

/** Where the native tools are looked up: the app's bundled prefix first, when it is the app's. */
export const toolsLookup = (install: Install): ToolLookup =>
  nodeLookup({ prefix: install.kind === "app" ? join(install.resources, "tools") : null })

/** The bundled samples study.sample copies from; a source run uses the repo's examples. */
export const samplesDirOf = (install: Install): string | undefined =>
  install.kind === "app" ? join(install.resources, "samples") : undefined
