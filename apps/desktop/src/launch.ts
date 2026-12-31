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
   * A test beside the person's own Loadpath (`--test-copy`, test-copy.ts); null for every other
   * launch. Its port and its place off the screen are one value: no launch has one without the other.
   */
  readonly testCopy: TestCopy | null
  /** When set, capture the window to this PNG after load and quit (smoke test). */
  readonly screenshot: string | null
  /** A stand-in update feed for trying the update in the title bar (updates/fake.ts). */
  readonly fakeUpdate: FakeUpdate | null
}

interface TestCopy {
  /** Where agents reach it: its own port, never AGENT_PORT. */
  readonly port: number
  /** Whether it shows its window, marked as a test copy; else nothing of it is on the screen. */
  readonly shown: boolean
}

/** The loopback port agents connect to. */
export const agentPortOf = ({ testCopy }: Pick<LaunchConfig, "testCopy">): number =>
  testCopy?.port ?? AGENT_PORT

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

/**
 * `--test-copy=<port>`, or `--test-copy=<port>,shown` for one with a window. An argument, never a
 * variable: agents look for an installed app on AGENT_PORT alone, and a variable left in a shell
 * would move and hide it silently.
 */
const parseTestCopy = (
  input: LaunchInput,
): { readonly copy: TestCopy | null } | { readonly error: string } => {
  const given = input.argv.find((a) => a === TEST_COPY || a.startsWith(`${TEST_COPY}=`))
  if (given === undefined) return { copy: null }
  const [, text = "", flag] = /^--test-copy=(\d+)(,shown)?$/.exec(given) ?? []
  const port = Number(text)
  if (port < 1 || port > 65535 || port === AGENT_PORT)
    return {
      error: `${TEST_COPY}=<port> takes a port other than ${AGENT_PORT}, optionally ",shown", got "${given}".`,
    }
  for (const name of ["LOADPATH_USER_DATA", "LOADPATH_STUDY_DIR"])
    if ((input.env[name] ?? "") === "")
      return { error: `A test copy needs folders of its own: set ${name}.` }
  return { copy: { port, shown: flag !== undefined } }
}

/**
 * From source, dev (`--dev` or LOADPATH_WEB_URL) loads the Vite dev server; otherwise the built apps/web.
 * From the repo, studies live in `<repo>/examples` and tools in `<repo>/.tools`; a
 * packaged app uses ~/Documents/Loadpath and its bundled resources and tools.
 * LOADPATH_STUDY_DIR puts the studies elsewhere.
 */
export const parseLaunch = (input: LaunchInput): LaunchResult => {
  const { join } = input.platform === "win32" ? win32 : posix
  const repo = input.isPackaged ? null : resolve(input.appPath, "..", "..")
  const webUrl = input.env["LOADPATH_WEB_URL"]
  // The page in the window acts as the person: an installed app loads its own and no other.
  const dev =
    !input.isPackaged && (input.argv.includes("--dev") || (webUrl !== undefined && webUrl !== ""))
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
  const testCopy = parseTestCopy(input)
  if ("error" in testCopy) return { ok: false, error: testCopy.error }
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
      testCopy: testCopy.copy,
      screenshot: screenshot === undefined || screenshot === "" ? null : resolve(screenshot),
      fakeUpdate,
    },
  }
}
