import { join, resolve } from "node:path"
import type { RendererSource } from "./protocol.ts"

export const DEFAULT_DEV_URL = "http://127.0.0.1:5178/"

/** Everything main needs to know about this launch, parsed once from the environment. */
export interface LaunchConfig {
  readonly renderer: RendererSource
  /** Study folder: relative geometry and study paths resolve against it. */
  readonly workDir: string
  /**
   * `bin/` of the tools prefix: `<repo>/.tools/env/bin` from the repo, `<resources>/tools/bin`
   * in a packaged app (the conda prefix packaging/src/build.ts stages).
   */
  readonly toolBinDir: string | null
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
 * From the repo, studies live in `<repo>/examples` and tools in `<repo>/.tools/env`; a
 * packaged app uses ~/Documents/Loadpath and its bundled resources and tools.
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
  return {
    ok: true,
    config: {
      renderer,
      workDir: repo === null ? join(input.documentsPath, "Loadpath") : join(repo, "examples"),
      toolBinDir:
        repo === null
          ? join(input.resourcesPath, "tools", "bin")
          : join(repo, ".tools", "env", "bin"),
      screenshot: screenshot === undefined || screenshot === "" ? null : resolve(screenshot),
    },
  }
}
