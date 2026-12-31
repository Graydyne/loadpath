import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { systemLocale } from "@loadpath/contracts"
import {
  type AppHost,
  DEFAULT_SWEEP_LIMIT,
  type FollowConfig,
  type Privacy,
  type RecoveryClock,
  type ScriptSpace,
  type Session,
  type Workspace,
  makeLibrary,
  makeSession,
  makeWorkspace,
} from "@loadpath/session-core"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { ownedTempDirScoped } from "@loadpath/temp"
import { type ToolPaths as ResolvedTools, resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect, Exit, FileSystem, Layer, Path, Scope } from "effect"
import { type Paper, type PrintPdf, paperFor } from "@loadpath/report"
import { nodeLayer } from "./node-layers.ts"
import {
  type FolderLimits,
  NO_FOLDER_LIMITS,
  agentLimitsOf,
  loadpathFolders,
} from "./agent-folders.ts"
import { chromiumPrinter } from "./pdf.ts"
import { machinePrivacy } from "./privacy.ts"
import { type Trash, systemTrash } from "./trash.ts"

/*
 * The session on this machine: the shared session core (@loadpath/session-core) on Node layers.
 */

export {
  DEFAULT_SWEEP_LIMIT,
  type Listener,
  type Session,
  type SessionClient,
  sessionSend,
} from "@loadpath/session-core"

/** Native tool paths a host gives; a tool left out (or null) is resolved from this process. */
export type ToolPaths = Partial<ResolvedTools>

/** The tools a session runs: the host's, and this process's lookup only for any it left out. */
const toolsOf = (given: ToolPaths = {}): ResolvedTools => {
  const { ccx, python, gmsh, gmshHelpers } = given
  if (ccx !== undefined && python !== undefined && gmsh !== undefined && gmshHelpers !== undefined)
    return { ccx, python, gmsh, gmshHelpers }
  const found = resolveTools()
  return {
    ccx: ccx ?? found.ccx,
    python: python ?? found.python,
    gmsh: gmsh ?? found.gmsh,
    gmshHelpers: gmshHelpers ?? found.gmshHelpers,
  }
}

export interface SessionOptions {
  /** The study folder: relative geometry and study paths resolve against it. */
  readonly workDir: string
  /**
   * Native tool paths, resolved once by the host (`resolveTools` from @loadpath/tools); default:
   * resolved from this process's environment when the session is created.
   */
  readonly tools?: ToolPaths
  /**
   * Where meshes and solver decks go, kept by the host. Default: a fresh folder in the OS temp
   * folder, owned by this process and removed when the session (or workspace) ends.
   */
  readonly scratchDir?: string
  /** Largest study.sweep accepted (guardrail against runaway agent sweeps). Default 25. */
  readonly sweepLimit?: number
  /**
   * Folders besides the study folder that agents may write (`--allow`), while no write limit is
   * set. People may use any path (PathOutsideStudy otherwise).
   */
  readonly allowedRoots?: readonly string[]
  /**
   * The only folders agents may read and write in (agent-folders.ts: environment, flags,
   * settings). Default: none, so agents read any file and write in the study folder.
   */
  readonly agentFolders?: FolderLimits
  /** "any": a script's paths are not limited (SessionConfig.scriptFiles). Default: as an agent's. */
  readonly scriptFiles?: "any"
  /** Folders no agent may read or write. Default: Loadpath's own (loadpathFolders). */
  readonly guardedFolders?: readonly string[]
  /**
   * The bundled samples study.sample copies from. Default: the repo's examples/, which holds them
   * when the server runs from source; a bundled host (the desktop app) passes its own.
   */
  readonly samplesDir?: string
  /**
   * Where copies of unsaved changes go, so a crash or a quit cannot lose them (the desktop's
   * userData/recovery, `loadpath serve`'s ~/.loadpath/recovery). Default: none are kept.
   */
  readonly recoveryDir?: string
  /** How long after the last change a recovery copy is written. Default 1 s. */
  readonly recoveryDebounceMs?: number
  /** When recovery copies are stamped and written. Default: the system clock. */
  readonly recoveryClock?: RecoveryClock
  /**
   * Prints PDF reports. Default: a headless Chromium found on this machine (playwright-core); the
   * desktop app passes Electron's printToPDF.
   */
  readonly printPdf?: PrintPdf
  /** The paper printed reports are laid out on. Default: by this process's locale (paperFor). */
  readonly paper?: Paper
  /**
   * Keep the studies as projects in `workDir` (the projects folder): saved after every change,
   * listed by project.list, deleted to the Trash. Default: off (studies save on study.save only).
   */
  readonly projects?: {
    /** Where project.delete moves files. Default: this machine's Trash (trash.ts). */
    readonly trash?: Trash
  }
  /** What a draft issue must not contain. Default: this machine's home, user and token files. */
  readonly privacy?: () => Privacy
  /**
   * How the part's file is followed: how long it must stay the same after a change before it is
   * read again (a CAD export writes in pieces), and how often it is checked for a change the
   * system's watch missed. Default: session-core DEFAULT_FOLLOW.
   */
  readonly follow?: FollowConfig
  /**
   * The company standards file the person chose (the desktop's preferences). Default: the first
   * loadpath.standards.json found walking up from the study's folder.
   */
  readonly standardsFile?: string | null
}

const RECOVERY_DEBOUNCE_MS = 1000

/** How soon a change made outside a command (a run ending) is saved; commands save at once. */
const AUTOSAVE_DEBOUNCE_MS = 200

/** The repo's examples/, where the samples live when the server runs from source. */
const REPO_SAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")

/** This machine's clock and timers, for recovery copies. */
const systemClock: RecoveryClock = {
  now: () => Date.now(),
  after: (ms, fire) => {
    const timer = setTimeout(fire, ms)
    return () => clearTimeout(timer)
  },
}

/** A session or workspace that holds its scratch folder until it is closed. */
export type Closable<A> = A & {
  /** End it: any job stops, then its scratch folder goes (unless the host gave its own). */
  readonly close: () => Promise<void>
}

/**
 * Run `acquire` in a scope of its own, which `close` closes. The one synchronous run here: the
 * scope is new, so no finalizer added to it runs (or suspends) before `close`.
 */
const closable = <A extends object>(acquire: Effect.Effect<A, never, Scope.Scope>): Closable<A> => {
  const scope = Scope.makeUnsafe()
  // oxlint-disable-next-line no-restricted-properties -- a fresh scope, open until `close`
  const value = Effect.runSync(acquire.pipe(Scope.provide(scope)))
  return { ...value, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) }
}

/** The host's scratch folder, or a fresh one of this process's for as long as the scope lasts. */
const scratchRoot = (given: string | undefined): Effect.Effect<string, never, Scope.Scope> =>
  given === undefined ? ownedTempDirScoped("loadpath-session-") : Effect.succeed(resolve(given))

/** A session whose scratch folder lasts as long as the scope. */
export const sessionScoped = (
  options: SessionOptions,
): Effect.Effect<Session, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scratchDir = yield* scratchRoot(options.scratchDir)
    return yield* sessionIn({ ...options, scratchDir }, undefined)
  })

export const createSession = (options: SessionOptions): Closable<Session> =>
  closable(sessionScoped(options))

/**
 * Study tabs on this machine: every tab a session made with `options`, in this process, so they
 * share its solver core pool and mesh memory pool. All of them mesh and solve in one scratch
 * folder, each tab in a folder of its own inside it, and a closed tab keeps its study there until
 * it is reopened; the folder lasts as long as the scope.
 */
export const workspaceScoped = (
  options: SessionOptions,
  app?: AppHost,
): Effect.Effect<Workspace, never, Scope.Scope> =>
  Effect.gen(function* () {
    const root = yield* scratchRoot(options.scratchDir)
    // Every tab's session ends in here, once the workspace has stopped opening them (below).
    const tabsScope = yield* Scope.fork(yield* Effect.scope)
    // The tabs' recovery copies are siblings: none is offered as an earlier launch's.
    const siblings = new Set<string>()
    let opened = 0
    const folder = (name: string): string => {
      const dir = join(root, name)
      mkdirSync(dir, { recursive: true })
      return dir
    }
    // Each tab's session in a scope of its own: ending the session (the workspace retires a closed
    // tab) closes that scope, which lets go of everything the session held.
    const runTab = Effect.runPromiseWith(yield* Effect.context())
    /** A tab's session; a script's works in the script's folder and keeps nothing by itself. */
    const tab = (script?: ScriptSpace): Effect.Effect<Session> =>
      Effect.flatMap(Scope.fork(tabsScope), (scope) => {
        opened += 1
        const scratchDir = folder(`tab-${opened}`)
        return sessionIn({ ...options, scratchDir }, siblings, script).pipe(
          Scope.provide(scope),
          Effect.map((session) => ({
            ...session,
            // Closing an already closed scope returns at once; the session's own end then waits
            // for the first end to finish.
            end: () => runTab(Scope.close(scope, Exit.void)).then(session.end),
          })),
        )
      })
    const projects =
      options.projects === undefined
        ? undefined
        : yield* Effect.gen(function* () {
            return makeLibrary({
              files: yield* FileSystem.FileSystem,
              path: yield* Path.Path,
              folder: resolve(options.workDir),
              trash: options.projects?.trash ?? systemTrash(),
            })
          }).pipe(Effect.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)))
    const workspace = makeWorkspace({
      first: yield* tab(),
      tabs: { open: (script) => runTab(tab(script)), closedDir: folder("closed-tabs") },
      ...(app === undefined ? {} : { app }),
      ...(projects === undefined
        ? {}
        : { projects: { library: projects, clock: options.recoveryClock ?? systemClock } }),
    })
    // Added after the tabs' scope, so it runs before it: no tab opens once their sessions go.
    yield* Effect.addFinalizer(() => Effect.promise(() => workspace.end()))
    return workspace
  })

export const createWorkspace = (options: SessionOptions, app?: AppHost): Closable<Workspace> =>
  closable(workspaceScoped(options, app))

/**
 * A session that ends with its scope: before its scratch folder goes, its job stops and its
 * recovery copies stop, so no late write makes a folder again after it was removed.
 */
const sessionIn = (
  options: SessionOptions & { readonly scratchDir: string },
  siblings: Set<string> | undefined,
  script?: ScriptSpace,
): Effect.Effect<Session, never, Scope.Scope> =>
  Effect.gen(function* () {
    const session = yield* makeSession({
      workDir: resolve(script?.folder ?? options.workDir),
      scratchDir: options.scratchDir,
      sweepLimit: script?.sweepLimit ?? options.sweepLimit ?? DEFAULT_SWEEP_LIMIT,
      allowedRoots: [...(options.allowedRoots ?? []), ...(script?.writes ?? [])].map((root) =>
        resolve(root),
      ),
      agentLimits: agentLimitsOf(
        options.agentFolders ?? NO_FOLDER_LIMITS,
        options.guardedFolders ?? loadpathFolders(),
      ),
      ...(options.scriptFiles === undefined ? {} : { scriptFiles: options.scriptFiles }),
      samplesDir: resolve(options.samplesDir ?? REPO_SAMPLES),
      recovery:
        options.recoveryDir === undefined || script !== undefined
          ? null
          : {
              dir: resolve(options.recoveryDir),
              debounceMs: options.recoveryDebounceMs ?? RECOVERY_DEBOUNCE_MS,
              clock: options.recoveryClock ?? systemClock,
              ...(siblings === undefined ? {} : { siblings }),
            },
      privacy: options.privacy ?? machinePrivacy,
      ...(options.follow === undefined ? {} : { follow: options.follow }),
      ...(options.standardsFile === undefined || options.standardsFile === null
        ? {}
        : { standardsFile: resolve(options.standardsFile) }),
      ...(options.projects === undefined
        ? {}
        : {
            autosave: {
              folder: () => resolve(options.workDir),
              debounceMs: AUTOSAVE_DEBOUNCE_MS,
              ...(script === undefined ? {} : { unkept: script.unkept }),
              clock: options.recoveryClock ?? systemClock,
            },
          }),
    }).pipe(
      Effect.provide(
        nodeLayer(toolsLayer(toolsOf(options.tools)), {
          printPdf: options.printPdf ?? chromiumPrinter(),
          paper: options.paper ?? paperFor(systemLocale()),
        }),
      ),
    )
    yield* Effect.addFinalizer(() => Effect.promise(() => session.end()))
    return session
  })
