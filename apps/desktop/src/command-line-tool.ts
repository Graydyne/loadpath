import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { CLI_DIR } from "@loadpath/packaging/cli-launcher"
import { type OsName, ProcessLayer, type ProcessOutput, runProcess } from "@loadpath/tools"
import { Effect } from "effect"
import { BrowserWindow, dialog } from "electron"
import {
  LINK_NAME,
  type LinkOutcome,
  PRINT_PATH,
  installLink,
  installLinkAsAdmin,
  onPath,
  outcomeMessage,
  pathFromShell,
  transientLocation,
} from "./command-link.ts"

/*
 * Loadpath › Install Command Line Tool, as dialogs: where to put the `loadpath` link, then what was
 * done in plain words. The decisions are command-link.ts's.
 */

type Box = Parameters<typeof dialog.showMessageBox>[0]
const show = (options: Box) => {
  const window = BrowserWindow.getFocusedWindow()
  return window === null ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options)
}

/** A program's output, or why it did not finish (not started, killed, out of time). */
const runFor = (
  command: string,
  args: readonly string[],
  seconds: number,
): Promise<ProcessOutput | string> =>
  Effect.runPromise(
    runProcess(
      { command, args, cwd: homedir() },
      { after: `${seconds} seconds`, onTimeout: () => `${command} took over ${seconds} s` },
    ).pipe(
      Effect.catch((error) => Effect.succeed(typeof error === "string" ? error : error.reason)),
      Effect.provide(ProcessLayer),
    ),
  )

/**
 * PATH as the person's login shell sets it: the app, started from the Dock or a desktop menu, has
 * a bare one. Without SHELL: macOS's default zsh, or sh, which every Linux has.
 */
const loginShellPath = async (platform: OsName): Promise<string | null> => {
  const shell = process.env["SHELL"] ?? (platform === "darwin" ? "/bin/zsh" : "/bin/sh")
  const ran = await runFor(shell, ["-ilc", PRINT_PATH], 5)
  return typeof ran === "string" ? null : pathFromShell(ran.stdout)
}

/** Run AppleScript that asks for an administrator's password; -128 is the person cancelling. */
const elevate = async (script: string): Promise<"done" | "cancelled"> => {
  const ran = await runFor("/usr/bin/osascript", ["-e", script], 600)
  if (typeof ran === "string") throw new Error(ran)
  if (ran.exitCode === 0) return "done"
  if (ran.stderr.includes("(-128)")) return "cancelled"
  throw new Error(ran.stderr.trim())
}

/**
 * The menu action, or null where the app ships no launcher (run from source, Windows). `resources`
 * is process.resourcesPath.
 */
export const commandLineTool = (options: {
  readonly resources: string
  readonly platform: OsName
  readonly packaged: boolean
  readonly log: (message: string) => void
}): (() => Promise<void>) | null => {
  const { resources, platform, log } = options
  if (!options.packaged || platform === "win32") return null
  const launcher = join(resources, CLI_DIR, LINK_NAME)
  const app = platform === "darwin" ? resolve(resources, "..", "..") : resolve(resources, "..")
  return async () => {
    const transient = transientLocation(resources, process.env)
    if (transient !== null) {
      await show({ type: "warning", message: "Install Loadpath first.", detail: transient })
      return
    }
    const home = homedir()
    const userDir = join(home, ".local", "bin")
    const systemDir = "/usr/local/bin"
    const places = platform === "darwin" ? [userDir, systemDir] : [userDir]
    const choice = await show({
      type: "question",
      message: "Install the loadpath command?",
      detail: [
        "Terminals and AI agents use it to run Loadpath; `loadpath mcp setup claude` connects Claude Code.",
        `It is a link to the command inside ${app}, so it keeps working when Loadpath updates. ~/.local/bin needs no password; /usr/local/bin is on every PATH but asks for an administrator's.`,
      ].join("\n\n"),
      buttons: [
        "Install in ~/.local/bin",
        ...(platform === "darwin" ? ["Install in /usr/local/bin…"] : []),
        "Cancel",
      ],
      defaultId: 0,
      cancelId: places.length,
      noLink: true,
    })
    const dir = places[choice.response]
    if (dir === undefined) return
    let outcome: LinkOutcome | null
    try {
      outcome =
        dir === userDir
          ? installLink(dir, launcher)
          : await installLinkAsAdmin(dir, launcher, elevate)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      log(`command line tool: ${why}`)
      await show({ type: "error", message: "The loadpath command was not installed.", detail: why })
      return
    }
    if (outcome === null) return
    log(`command line tool: ${outcome.kind} ${outcome.link}`)
    const path = outcome.kind === "refused" ? null : await loginShellPath(platform)
    const said = outcomeMessage(outcome, { app, home, onPath: onPath(dir, path) })
    await show({ ...said, buttons: ["OK"] })
  }
}
