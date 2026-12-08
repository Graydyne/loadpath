import { join, resolve } from "node:path"
import type { RendererSource } from "./protocol.ts"

export const DEFAULT_DEV_URL = "http://127.0.0.1:5178/"

/** Everything main needs to know about this launch, parsed once from the environment. */
export interface LaunchConfig {
  readonly renderer: RendererSource
  /**
   * The projects folder (and study folder: relative paths resolve against it), unless the person
   * chose another (prefs.ts projectsFolderOf).
   */
  readonly workDir: string
  /** LOADPATH_STUDY_DIR set it: the person's choice does not apply (tests, side-by-side runs). */
  readonly projectsFixed: boolean
  /**
   * Where @loadpath/tools looks for the native tools: a packaged app's bundled prefix
   * (`<resources>/tools`, staged by packaging/src/build.ts), or the repo checkout (a git worktree
   * without `.tools` runs its main worktree's).
   */
  readonly tools: { readonly prefix: string | null; readonly root: string | null }
  /** The bundled samples study.sample copies from: `<resources>/samples`, or the repo's examples. */
  readonly samplesDir: string
  /** When set, capture the window to this PNG after load and quit (smoke test). */
  readonly screenshot: string | null
}

export interface LaunchInput {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly argv: readonly string[]
  readonly isPackaged: boolean
  /** app.getAppPath(): apps/desktop when unpackaged. */
  readonly appPath: string
  readonly resourcesPath: string
  readonly documentsPath: string
}

export type LaunchResult =
  | { readonly ok: true; readonly config: LaunchConfig }
  | { readonly ok: false; readonly error: string }

const parseDevUrl = (raw: string): URL | null => {
  try {
    const url = new URL(raw)
    return url.protocol === "http:" || url.protocol === "https:" ? url : null
  } catch {
    return null
  }
}

/**
 * Dev (`--dev` or LOADPATH_WEB_URL) loads the Vite dev server; otherwise the built apps/web.
 * From the repo, studies live in `<repo>/examples` and tools in `<repo>/.tools`; a
 * packaged app uses ~/Documents/Loadpath and its bundled resources and tools.
 * LOADPATH_STUDY_DIR puts the studies elsewhere.
 */
export const parseLaunch = (input: LaunchInput): LaunchResult => {
  const repo = input.isPackaged ? null : resolve(input.appPath, "..", "..")
  const webUrl = input.env["LOADPATH_WEB_URL"]
  const dev = input.argv.includes("--dev") || (webUrl !== undefined && webUrl !== "")
  let renderer: RendererSource
  if (dev) {
    const url = parseDevUrl(webUrl === undefined || webUrl === "" ? DEFAULT_DEV_URL : webUrl)
    if (url === null) {
      return { ok: false, error: `LOADPATH_WEB_URL must be an http(s) URL, got "${webUrl}".` }
    }
    renderer = { kind: "dev", url }
  } else {
    renderer = {
      kind: "dist",
      root: repo === null ? join(input.resourcesPath, "web") : join(repo, "apps", "web", "dist"),
    }
  }
  const screenshot = input.env["LOADPATH_SCREENSHOT"]
  // Tests and side-by-side runs keep their studies (and copied samples) in a folder of their own.
  const studyDir = input.env["LOADPATH_STUDY_DIR"]
  return {
    ok: true,
    config: {
      renderer,
      workDir:
        studyDir !== undefined && studyDir !== ""
          ? resolve(studyDir)
          : repo === null
            ? join(input.documentsPath, "Loadpath")
            : // Every study saves itself as a project: never into the repo's tracked examples.
              join(repo, ".loadpath-dev", "Projects"),
      projectsFixed: studyDir !== undefined && studyDir !== "",
      tools:
        repo === null
          ? { prefix: join(input.resourcesPath, "tools"), root: null }
          : { prefix: null, root: repo },
      samplesDir: repo === null ? join(input.resourcesPath, "samples") : join(repo, "examples"),
      screenshot: screenshot === undefined || screenshot === "" ? null : resolve(screenshot),
    },
  }
}
