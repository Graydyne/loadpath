import { posix, resolve, win32 } from "node:path"
import { ReleaseVersionSchema } from "@loadpath/contracts"
import { AGENT_PORT } from "@loadpath/contracts/desktop"
import { CLI_DIR, commandFor, launcherName } from "@loadpath/packaging/cli-launcher"
import type { OsName } from "@loadpath/tools"
import { Schema } from "effect"
import type { RendererSource } from "./protocol.ts"

const DEFAULT_DEV_URL = "http://127.0.0.1:5178/"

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
  /**
   * The command that starts this build's MCP connector, named to connectors of another protocol:
   * the app's own launcher (`<resources>/cli/loadpath`), or the checkout's CLI run from source.
   */
  readonly connector: string
  /** The same connector as an agent's config starts it: what the Connect your agent dialog writes. */
  readonly connectorLaunch: { readonly command: string; readonly args: readonly string[] }
  /**
   * The loopback port agents connect to: AGENT_PORT, or a test copy's own, or for an app run from
   * source LOADPATH_AGENT_PORT, so it can run beside the installed app and be driven on its own.
   */
  readonly agentPort: number
  /** Started with --test-copy=<port>: the window's title says so. */
  readonly testCopy: boolean
  /** When set, capture the window to this PNG after load and quit (smoke test). */
  readonly screenshot: string | null
  /** A stand-in update feed for trying the update in the title bar (updates/fake.ts). */
  readonly fakeUpdate: FakeUpdate | null
}

/**
 * LOADPATH_FAKE_UPDATE=0.9.0 offers that version from a stand-in feed; "0.9.0,fail" fails the
 * first download, "0.9.0,offline" every check. Only unpackaged: an installed app always uses its
 * real feed, or none.
 */
export interface FakeUpdate {
  readonly version: string
  readonly failFirstDownload: boolean
  readonly offline: boolean
}

const FAKE_FLAGS = ["fail", "offline"]

const isReleaseVersion = Schema.is(ReleaseVersionSchema)

export interface LaunchInput {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly argv: readonly string[]
  readonly isPackaged: boolean
  /** app.getAppPath(): apps/desktop when unpackaged. */
  readonly appPath: string
  readonly resourcesPath: string
  readonly documentsPath: string
  /** The OS the app runs on: its paths, and its launcher's name (loadpath.cmd on Windows). */
  readonly platform: OsName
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

const TEST_COPY = "--test-copy"

const portFrom = (text: string): number | null => {
  const port = Number(text)
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

/**
 * `--test-copy=<port>`: this launch, packaged or not, is a test beside the person's own Loadpath,
 * with a port and folders apart from it. An argument, never a variable: agents look for an
 * installed app on AGENT_PORT alone, and a variable left in a shell would move it silently.
 */
const testCopyPort = (
  input: LaunchInput,
): { readonly port: number | null } | { readonly error: string } => {
  const given = input.argv.find((a) => a === TEST_COPY || a.startsWith(`${TEST_COPY}=`))
  if (given === undefined) return { port: null }
  const port = portFrom(given.slice(TEST_COPY.length + 1))
  if (port === null || port === AGENT_PORT)
    return { error: `${TEST_COPY}=<port> takes a port other than ${AGENT_PORT}, got "${given}".` }
  for (const name of ["LOADPATH_USER_DATA", "LOADPATH_STUDY_DIR"])
    if ((input.env[name] ?? "") === "")
      return { error: `A test copy needs folders of its own: set ${name}.` }
  return { port }
}

/**
 * Dev (`--dev` or LOADPATH_WEB_URL) loads the Vite dev server; otherwise the built apps/web.
 * From the repo, studies live in `<repo>/examples` and tools in `<repo>/.tools`; a
 * packaged app uses ~/Documents/Loadpath and its bundled resources and tools.
 * LOADPATH_STUDY_DIR puts the studies elsewhere.
 */
export const parseLaunch = (input: LaunchInput): LaunchResult => {
  const { join } = input.platform === "win32" ? win32 : posix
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
  const givenPort = input.isPackaged ? undefined : input.env["LOADPATH_AGENT_PORT"]
  const copy = testCopyPort(input)
  if ("error" in copy) return { ok: false, error: copy.error }
  const agentPort =
    copy.port ?? (givenPort === undefined || givenPort === "" ? AGENT_PORT : portFrom(givenPort))
  if (agentPort === null)
    return { ok: false, error: `LOADPATH_AGENT_PORT must be 1..65535, got "${givenPort}".` }
  const screenshot = input.env["LOADPATH_SCREENSHOT"]
  const fake = input.isPackaged ? undefined : input.env["LOADPATH_FAKE_UPDATE"]
  let fakeUpdate: FakeUpdate | null = null
  if (fake !== undefined && fake !== "") {
    const [version = "", flag] = fake.split(",")
    if (!isReleaseVersion(version) || (flag !== undefined && !FAKE_FLAGS.includes(flag)))
      return {
        ok: false,
        error: `LOADPATH_FAKE_UPDATE takes a version, optionally ",fail" or ",offline" ("0.9.0,fail"), got "${fake}".`,
      }
    fakeUpdate = { version, failFirstDownload: flag === "fail", offline: flag === "offline" }
  }
  // Tests and side-by-side runs keep their studies (and copied samples) in a folder of their own.
  const studyDir = input.env["LOADPATH_STUDY_DIR"]
  const bundled = join(input.resourcesPath, CLI_DIR, launcherName(input.platform))
  const script = repo === null ? null : join(repo, "apps", "cli", "bin", "loadpath.js")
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
      connector: script === null ? bundled : `node ${script}`,
      connectorLaunch:
        script === null
          ? commandFor(input.platform, bundled, ["mcp"])
          : { command: "node", args: [script, "mcp"] },
      agentPort,
      testCopy: copy.port !== null,
      screenshot: screenshot === undefined || screenshot === "" ? null : resolve(screenshot),
      fakeUpdate,
    },
  }
}
