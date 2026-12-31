import { mkdirSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/*
 * Loadpath as the release checks start it: never touching the Loadpath of the person whose
 * computer this is. Its app listens on 7878, where the CLI looks by default, and its settings and
 * the agents' configs are under HOME. So a command here is headless or is given a port of its own,
 * by its type, and an app starts as a test copy (testCopy):
 * a port and folders of its own, and nothing on the screen. (packaging/test/isolated-cli.test.ts)
 */

/** Where the person's app listens (AGENT_PORT in @loadpath/contracts/desktop). */
export const PERSONS_PORT = 7878

declare const own: unique symbol
/** A port nothing listened on when freePort looked, and never the person's app's. */
export type OwnPort = number & { readonly [own]: true }

/** Whether nothing listens on 127.0.0.1:`port`. */
const portIsFree = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const server = createServer()
    server.once("error", () => done(false))
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)))
  })

/** `port` once checked, or null when it is the person's app's or in use. */
export const ownPort = async (port: number): Promise<OwnPort | null> =>
  port !== PERSONS_PORT && (await portIsFree(port)) ? (port as OwnPort) : null

/** A port nothing listens on, chosen by the OS and checked. */
export const freePort = async (): Promise<OwnPort> => {
  const offered = await new Promise<number>((done, fail) => {
    const server = createServer()
    server.once("error", fail)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      server.close(() => done(port))
    })
  })
  return (await ownPort(offered)) ?? freePort()
}

/** A packaged app as the checks start it: beside the person's Loadpath, never reaching it. */
export interface TestCopy {
  readonly file: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
  /** Where its agent server listens. */
  readonly port: OwnPort
  /** Its userData folder, which holds its token. */
  readonly userData: string
}

/**
 * The app `file` with folders in `root` and its agent server on `port`. The port is an argument,
 * not a variable, so no shell or login item can pass it on to a person's app
 * (apps/desktop/src/launch.ts parses it, and refuses the person's port). It also keeps the app off
 * the screen and out of the Dock (apps/desktop/src/test-copy.ts).
 */
export const testCopy = (
  file: string,
  root: string,
  port: OwnPort,
  env: NodeJS.ProcessEnv,
  /** Another userData folder than the one in `root`. */
  userData = join(root, "u d"),
): TestCopy => ({
  file,
  args: [`--test-copy=${port}`],
  env: { ...ownFolders(root, env), LOADPATH_USER_DATA: userData },
  port,
  userData,
})

/** What the checks ask of the CLI. Every command that could look for an app is headless. */
export type CliCall =
  | { readonly command: "--version" }
  /** doctor asks what listens on its port, --headless or not: it gets one where nothing does. */
  | { readonly command: "doctor"; readonly port: OwnPort; readonly args: readonly string[] }
  | { readonly command: "run" | "report" | "mcp"; readonly args: readonly string[] }

export const cliArgs = (call: CliCall): readonly string[] => {
  switch (call.command) {
    case "--version":
      return [call.command]
    case "doctor":
      return [call.command, ...call.args, "--port", String(call.port)]
    case "run":
    case "report":
    case "mcp":
      return [call.command, ...call.args, "--headless"]
  }
}

/** A program and its arguments, as spawn takes them. */
export interface CommandLine {
  readonly file: string
  readonly args: readonly string[]
}

const REPO_CLI = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "apps",
  "cli",
  "bin",
  "loadpath.js",
)

/** This checkout's CLI. */
export const repoCli = (call: CliCall): CommandLine => ({
  file: process.execPath,
  args: [REPO_CLI, ...cliArgs(call)],
})

/** Where agents' configs and settings are when it is not HOME: the person's, if inherited. */
const PERSONS_FOLDERS = [
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "LOADPATH_TOKEN",
]

/**
 * `env` with every folder Loadpath uses inside `root`, made here: short names, since a socket's path
 * must fit in 103 bytes, with a space and an accent, as a person's can have. An installed app repairs the
 * agents' configs under HOME as it starts, so HOME is one of them.
 */
export const ownFolders = (root: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const folders = {
    HOME: join(root, "h é"),
    LOADPATH_HOME: join(root, "h é", ".loadpath"),
    LOADPATH_USER_DATA: join(root, "u d"),
    LOADPATH_STUDY_DIR: join(root, "studies"),
  }
  for (const dir of Object.values(folders)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  return {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => !PERSONS_FOLDERS.includes(name))),
    ...folders,
  }
}
