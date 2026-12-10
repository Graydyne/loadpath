/*
 * The `loadpath` command a packaged app ships, under `<resources>/cli`:
 *
 *   lib/loadpath.mjs        the CLI, bundled by apps/desktop/scripts/bundles.ts
 *   skill/loadpath-fea.md   the agent playbook @loadpath/mcp serves, read beside the bundle
 *   loadpath, loadpath.cmd  the launcher, written here by the afterPack hook
 *
 * The launcher runs the bundle with the app's own executable as Node (ELECTRON_RUN_AS_NODE: the
 * runAsNode fuse is left on), so the command needs no Node of its own. It finds the app from its
 * own real path, following the link "Install Command Line Tool" puts on PATH, so a link to an app
 * that an update replaced in place keeps working. It tells the CLI where the app's resources are
 * (its tools and samples) and the command it was started as, which `loadpath mcp setup` registers
 * (apps/cli/src/install.ts reads both).
 *
 * It sits in Contents/Resources, not Contents/MacOS: macOS seals it into the app's signature as a
 * resource, so editing it breaks the signature, and it needs no signature of its own.
 */

/** The command's folder, under the app's resources. */
export const CLI_DIR = "cli"
/** The bundled CLI, under CLI_DIR. */
export const CLI_SCRIPT = "lib/loadpath.mjs"
/** The playbook @loadpath/mcp reads at `<bundle dir>/../skill/`, under CLI_DIR. */
export const CLI_SKILL = "skill/loadpath-fea.md"

/** What the launcher tells the CLI; apps/cli/src/install.ts reads the same names. */
export const APP_RESOURCES_ENV = "LOADPATH_APP_RESOURCES"
export const APP_COMMAND_ENV = "LOADPATH_APP_COMMAND"

export type LauncherOs = "darwin" | "linux" | "win32"

/** The names electron-builder gives the app's executable (from its packager). */
export interface ExecutableNames {
  /** appInfo.productFilename: the macOS bundle's and the Windows .exe's name. */
  readonly productFilename: string
  /** The Linux packager's executableName (lowercase, sanitized). */
  readonly executableName: string
}

/**
 * Loadpath's own names, as apps/desktop/package.json's build config gives them (productName and
 * linux.executableName; test/cli-launcher.test.ts holds the two equal). The Linux executable is
 * not `loadpath`: the .deb puts that name on PATH for this command (deb-scripts.ts).
 */
export const APP_EXECUTABLE: ExecutableNames = {
  productFilename: "Loadpath",
  executableName: "loadpath-desktop",
}

/** The app's executable, relative to its resources folder. */
export const executableFromResources = (os: LauncherOs, names: ExecutableNames): string => {
  if (os === "darwin") return `../MacOS/${names.productFilename}`
  if (os === "win32") return `..\\${names.productFilename}.exe`
  return `../${names.executableName}`
}

export interface LauncherFile {
  /** Under CLI_DIR. */
  readonly name: string
  readonly text: string
  readonly mode: number
}

const shQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

const posixLauncher = (executable: string): string => `#!/bin/sh
# loadpath: the command line of the Loadpath app around it (see packaging/src/cli-launcher.ts).
# Runs the bundled CLI with the app's own executable as Node.
self=$0
while [ -L "$self" ]; do
  target=$(readlink "$self")
  case $target in
    /*) self=$target ;;
    *) self=$(dirname "$self")/$target ;;
  esac
done
resources=$(cd "$(dirname "$self")/.." && pwd -P) || exit 1
${APP_RESOURCES_ENV}=$resources
${APP_COMMAND_ENV}=$0
ELECTRON_RUN_AS_NODE=1
export ${APP_RESOURCES_ENV} ${APP_COMMAND_ENV} ELECTRON_RUN_AS_NODE
exec "$resources"/${shQuote(executable)} "$resources"/${shQuote(`${CLI_DIR}/${CLI_SCRIPT}`)} "$@"
`

const windowsLauncher = (executable: string): string =>
  [
    "@echo off",
    "rem loadpath: the command line of the Loadpath app around it (packaging/src/cli-launcher.ts).",
    "setlocal",
    `set "${APP_RESOURCES_ENV}=%~dp0.."`,
    `set "${APP_COMMAND_ENV}=%~f0"`,
    'set "ELECTRON_RUN_AS_NODE=1"',
    `"%~dp0..\\${executable}" "%~dp0${CLI_SCRIPT.replaceAll("/", "\\")}" %*`,
    "",
  ].join("\r\n")

/** The launcher's file name under CLI_DIR: a batch file on Windows. */
export const launcherName = (os: LauncherOs): string =>
  os === "win32" ? "loadpath.cmd" : "loadpath"

/** A program and its arguments, started without a shell. */
export interface Command {
  readonly command: string
  readonly args: readonly string[]
}

/**
 * How a program that starts no shell (an MCP client) runs `command`. Windows starts no batch file
 * that way (Node refuses one outright since CVE-2024-27980), so cmd runs it there; /d skips the
 * person's cmd AutoRun. `loadpath` without a path is the launcher found on PATH, a batch file too.
 */
export const commandFor = (os: LauncherOs, command: string, args: readonly string[]): Command =>
  os === "win32" && (/\.(cmd|bat)$/i.test(command) || command === "loadpath")
    ? { command: "cmd", args: ["/d", "/c", command, ...args] }
    : { command, args }

/** The launcher for one OS: a shell script on macOS and Linux, a batch file on Windows. */
export const launcherFor = (os: LauncherOs, names: ExecutableNames): LauncherFile => {
  const executable = executableFromResources(os, names)
  return os === "win32"
    ? { name: launcherName(os), text: windowsLauncher(executable), mode: 0o644 }
    : { name: launcherName(os), text: posixLauncher(executable), mode: 0o755 }
}
