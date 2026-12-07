import { randomBytes } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { type Os, currentOs } from "@loadpath/tools"
import { Option, Schema } from "effect"

/*
 * Every server that agents may reach (`loadpath serve`, the desktop app's agent server) has a
 * bearer token made at launch. It is written to `agent-token-<port>`, one file
 * per server so two never overwrite each other, readable by the user only; `loadpath mcp`
 * reads it from there to connect: another local user or a web page cannot. "The user only" is
 * mode 0600 on macOS and Linux, and on Windows an ACL with one entry, the user, and inheritance
 * removed (`Os.restrictToUser`), so it holds even when LOADPATH_HOME points outside the profile.
 */

/** The file name for the server on `port`. */
export const agentTokenFile = (port: number): string => `agent-token-${port}`

const FILE_PATTERN = /^agent-token-\d+$/

/** Whether a file name is an agent token file's. */
export const isAgentTokenFile = (name: string): boolean => FILE_PATTERN.test(name)

export const AgentTokenSchema = Schema.Struct({
  port: Schema.Int,
  token: Schema.NonEmptyString,
  /** The server's process, so a lookup without a port can skip files a crash left behind. */
  pid: Schema.Int,
})
export type AgentToken = typeof AgentTokenSchema.Type

/** A fresh per-launch token: 256 random bits. */
export const newToken = (): string => randomBytes(32).toString("hex")

/** Where `loadpath serve` keeps its token: $LOADPATH_HOME, else ~/.loadpath. */
export const cliTokenDir = (env: NodeJS.ProcessEnv = process.env, home = homedir()): string =>
  env["LOADPATH_HOME"] ?? join(home, ".loadpath")

/**
 * The desktop app's folder (Electron's userData for productName "Loadpath") on this platform, or
 * $LOADPATH_USER_DATA, which the app also takes as its userData (tests point it at a temp folder).
 */
export const desktopTokenDir = (
  os: Os = currentOs(),
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string => {
  const given = env["LOADPATH_USER_DATA"]
  if (given !== undefined && given !== "") return given
  const at = os.path.join
  if (os.name === "darwin") return at(home, "Library", "Application Support", "Loadpath")
  if (os.windows) return at(env["APPDATA"] ?? at(home, "AppData", "Roaming"), "Loadpath")
  return at(env["XDG_CONFIG_HOME"] ?? at(home, ".config"), "Loadpath")
}

/**
 * Write this process's token for the server on `port` to `<dir>/agent-token-<port>`, readable
 * and writable by the user only.
 */
export const writeAgentToken = async (
  dir: string,
  { port, token }: { readonly port: number; readonly token: string },
  os: Os = currentOs(),
): Promise<string> => {
  const entry: AgentToken = { port, token, pid: process.pid }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, agentTokenFile(port))
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
  // The mode above is narrowed by the umask only and means nothing on Windows; restrict the
  // file for real, then swap it in at once. A failure leaves no token behind.
  try {
    os.restrictToUser(temp)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
  await rename(temp, path)
  return path
}

const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(AgentTokenSchema))

interface Found {
  readonly entry: AgentToken
  readonly path: string
  readonly mtime: number
}

const readEntry = async (path: string): Promise<Found | null> => {
  try {
    const [text, info] = await Promise.all([readFile(path, "utf8"), stat(path)])
    const entry = decodeEntry(text.trim())
    return Option.isSome(entry) ? { entry: entry.value, path, mtime: info.mtimeMs } : null
  } catch {
    return null
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it exists but belongs to someone else.
    return error instanceof Error && "code" in error && error.code === "EPERM"
  }
}

const listTokenFiles = async (dir: string): Promise<readonly string[]> => {
  try {
    return (await readdir(dir)).filter((name) => FILE_PATTERN.test(name)).map((n) => join(dir, n))
  } catch {
    return []
  }
}

/** Remove the token file for `port`, if it still holds `token` (a newer server may own it now). */
export const removeAgentToken = async (dir: string, port: number, token: string): Promise<void> => {
  const path = join(dir, agentTokenFile(port))
  const found = await readEntry(path)
  if (found?.entry.token === token) await rm(path, { force: true })
}

/**
 * The token for the server on `port`, from the newest of its files in `dirs`. Without a port, the
 * newest token file whose server process is still running. Null when there is none.
 */
export const readAgentToken = async (
  dirs: readonly string[],
  port?: number,
): Promise<AgentToken | null> => (await readAgentTokenFile(dirs, port))?.entry ?? null

/** As `readAgentToken`, with the file it came from. */
export const readAgentTokenFile = async (
  dirs: readonly string[],
  port?: number,
): Promise<{ readonly entry: AgentToken; readonly path: string } | null> => {
  const paths =
    port === undefined
      ? (await Promise.all(dirs.map(listTokenFiles))).flat()
      : dirs.map((dir) => join(dir, agentTokenFile(port)))
  const found = (await Promise.all(paths.map(readEntry))).filter(
    (f): f is Found =>
      f !== null && (port === undefined ? alive(f.entry.pid) : f.entry.port === port),
  )
  const newest = found.toSorted((a, b) => b.mtime - a.mtime)[0]
  return newest === undefined ? null : { entry: newest.entry, path: newest.path }
}
