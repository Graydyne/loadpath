import { lstatSync, mkdirSync, readlinkSync, realpathSync, renameSync, symlinkSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { errnoCode } from "@loadpath/tools"

/*
 * Loadpath › Install Command Line Tool: a `loadpath` link on PATH to the launcher inside the app
 * (packaging/src/cli-launcher.ts). A link, not a copy: Squirrel replaces the app in place on
 * update, so the link keeps pointing at the current version. Installing again changes nothing; a
 * link to Loadpath's launcher somewhere else (the app was moved) is repointed; anything else
 * named `loadpath` is left alone.
 */

export const LINK_NAME = "loadpath"

/** What a `loadpath` in the chosen folder is now. */
export type LinkState =
  | { readonly kind: "missing" }
  | { readonly kind: "current" }
  /** A link to Loadpath's launcher at another place: an old location of the app, maybe gone. */
  | { readonly kind: "stale"; readonly target: string }
  /** Something else named loadpath (a file, or a link elsewhere): never replaced. */
  | { readonly kind: "taken"; readonly what: string }

export type LinkOutcome =
  | { readonly kind: "created"; readonly link: string }
  | { readonly kind: "repointed"; readonly link: string; readonly previous: string }
  | { readonly kind: "unchanged"; readonly link: string }
  | { readonly kind: "refused"; readonly link: string; readonly why: string }

/** A launcher inside a packaged Loadpath: `<x>.app/Contents/Resources/cli/loadpath` or `<x>/resources/cli/loadpath`. */
const LAUNCHER_PATH = /(?:\.app\/Contents\/Resources|\/resources)\/cli\/loadpath$/

const realOrNull = (path: string): string | null => {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

export const linkState = (link: string, launcher: string): LinkState => {
  let isLink: boolean
  try {
    isLink = lstatSync(link).isSymbolicLink()
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return { kind: "missing" }
    throw error
  }
  if (!isLink) return { kind: "taken", what: "a file that is not a link to Loadpath" }
  const target = resolve(dirname(link), readlinkSync(link))
  const real = realOrNull(link)
  if (target === launcher || (real !== null && real === realOrNull(launcher)))
    return { kind: "current" }
  return LAUNCHER_PATH.test(target)
    ? { kind: "stale", target }
    : { kind: "taken", what: `a link to ${basename(target)}` }
}

/**
 * Put the link in `dir` (made if missing), which this process can write. The link is made beside
 * its final name and renamed over it, so a repointed link is never missing for a moment.
 */
export const installLink = (dir: string, launcher: string): LinkOutcome => {
  const link = join(dir, LINK_NAME)
  const state = linkState(link, launcher)
  if (state.kind === "current") return { kind: "unchanged", link }
  if (state.kind === "taken")
    return {
      kind: "refused",
      link,
      why: `${link} is already there: ${state.what}. Loadpath left it alone.`,
    }
  mkdirSync(dir, { recursive: true })
  const temporary = join(dir, `.${LINK_NAME}-${process.pid}.tmp`)
  symlinkSync(launcher, temporary)
  renameSync(temporary, link)
  return state.kind === "stale"
    ? { kind: "repointed", link, previous: state.target }
    : { kind: "created", link }
}

const shQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const appleScriptString = (s: string) => `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`

/** AppleScript that makes the link as root, after macOS asks for an administrator's password. */
export const adminLinkScript = (dir: string, launcher: string): string =>
  `do shell script ${appleScriptString(
    `/bin/mkdir -p ${shQuote(dir)} && /bin/ln -sfn ${shQuote(launcher)} ${shQuote(join(dir, LINK_NAME))}`,
  )} with administrator privileges`

/**
 * Put the link in a folder this process may not write (/usr/local/bin): directly when it can,
 * else through `elevate`, which runs adminLinkScript and says whether the person went ahead.
 * Null when they cancelled the password prompt.
 */
export const installLinkAsAdmin = async (
  dir: string,
  launcher: string,
  elevate: (script: string) => Promise<"done" | "cancelled">,
): Promise<LinkOutcome | null> => {
  const link = join(dir, LINK_NAME)
  const before = linkState(link, launcher)
  try {
    return installLink(dir, launcher)
  } catch (error) {
    const code = errnoCode(error)
    if (code !== "EACCES" && code !== "EPERM") throw error
  }
  if ((await elevate(adminLinkScript(dir, launcher))) === "cancelled") return null
  if (linkState(link, launcher).kind !== "current")
    return { kind: "refused", link, why: `${link} could not be made.` }
  return before.kind === "stale"
    ? { kind: "repointed", link, previous: before.target }
    : { kind: "created", link }
}

/**
 * Why the app cannot link to itself where it runs now, or null. A link must outlive this launch:
 * not a copy macOS made to run a quarantined app (App Translocation), a mounted disk image, an
 * AppImage (mounted at a new place every launch) or the portable Windows .exe (unpacked into a
 * new temporary folder every launch). An agent's config must outlive it too (agent-connections.ts).
 */
export const transientLocation = (
  resources: string,
  env: Readonly<Record<string, string | undefined>>,
): string | null => {
  if (resources.includes("/AppTranslocation/"))
    return "Loadpath is running from a temporary copy macOS made of it. Move Loadpath to your Applications folder, open it from there, then install the command."
  if (resources.startsWith("/Volumes/"))
    return "Loadpath is running from its disk image. Drag it to your Applications folder, open it from there, then install the command."
  if ((env["APPIMAGE"] ?? "") !== "")
    return "An AppImage is mounted at a new place every time it starts, so a link to it would break. Install the .deb package to get the command and connect agents."
  // electron-builder's portable .exe sets these, and unpacks the app into a new temporary folder.
  if ((env["PORTABLE_EXECUTABLE_DIR"] ?? "") !== "")
    return "The portable Loadpath unpacks itself into a new temporary folder every time it starts, so a link to it would break. Install Loadpath with its installer to get the command and connect agents."
  return null
}

const MARK = "<<loadpath-path>>"

/** The shell command that prints PATH after a marker, so startup noise can be told apart. */
export const PRINT_PATH = `printf '\\n${MARK}%s\\n' "$PATH"`

/** The PATH a login shell printed with PRINT_PATH; null when it printed none. */
export const pathFromShell = (stdout: string): string | null => {
  const line = stdout
    .split("\n")
    .findLast((l) => l.startsWith(MARK))
    ?.slice(MARK.length)
  return line === undefined ? null : line.trim()
}

/** Whether `dir` is one of a PATH's folders (null: the PATH is unknown). */
export const onPath = (dir: string, path: string | null): boolean | null =>
  path === null ? null : path.split(":").some((d) => d !== "" && resolve(d) === resolve(dir))

export interface Message {
  readonly type: "info" | "warning"
  readonly message: string
  readonly detail: string
}

const tilde = (path: string, home: string) =>
  path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path

/** What the dialog says after an install, in plain words. */
export const outcomeMessage = (
  outcome: LinkOutcome,
  context: {
    readonly home: string
    /** Whether the link's folder is on the login shell's PATH; null when that is unknown. */
    readonly onPath: boolean | null
  },
): Message => {
  const link = tilde(outcome.link, context.home)
  if (outcome.kind === "refused")
    return {
      type: "warning",
      message: "The loadpath command was not installed.",
      detail: outcome.why.replaceAll(outcome.link, link),
    }
  const dir = tilde(dirname(outcome.link), context.home)
  const what =
    outcome.kind === "created"
      ? `${link} now runs the command inside Loadpath.`
      : outcome.kind === "repointed"
        ? `${link} pointed at another copy of Loadpath; it now runs the command inside this one.`
        : `${link} already runs the command inside Loadpath; nothing changed.`
  const exportLine =
    dir === "~/.local/bin"
      ? 'export PATH="$HOME/.local/bin:$PATH"'
      : `export PATH="${dirname(outcome.link)}:$PATH"`
  const path =
    context.onPath === true
      ? []
      : [
          context.onPath === false
            ? `${dir} is not on your PATH yet. Add this line to ~/.zshrc (or your shell's startup file), then open a new terminal:`
            : `If a new terminal says "command not found", add this line to ~/.zshrc (or your shell's startup file):`,
          exportLine,
        ]
  return {
    type: context.onPath === false ? "warning" : "info",
    message:
      outcome.kind === "unchanged"
        ? "The loadpath command is already installed."
        : outcome.kind === "repointed"
          ? "The loadpath command is repaired."
          : "The loadpath command is installed.",
    detail: [
      what,
      ...path,
      "To connect an agent, run: loadpath mcp setup claude (or claude-desktop, cursor, codex, gemini).",
    ].join("\n\n"),
  }
}
