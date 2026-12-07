import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { systemLocale } from "@loadpath/contracts"
import {
  DEFAULT_SWEEP_LIMIT,
  type Privacy,
  type RecoveryClock,
  type Session,
  makeSession,
} from "@loadpath/session-core"
import { type ToolPaths as ResolvedTools, resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect } from "effect"
import { type Paper, type PrintPdf, paperFor } from "@loadpath/report"
import { nodeLayer } from "./node-layers.ts"
import { chromiumPrinter } from "./pdf.ts"
import { machinePrivacy } from "./privacy.ts"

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
  /** Where meshes and solver decks go; default: a fresh folder in the OS temp dir. */
  readonly scratchDir?: string
  /** Largest study.sweep accepted (guardrail against runaway agent sweeps). Default 25. */
  readonly sweepLimit?: number
  /**
   * Folders besides the study folder that agents may read and write (the user's chosen folders).
   * People may use any path; agents only these and the study folder (PathOutsideStudy otherwise).
   */
  readonly allowedRoots?: readonly string[]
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
  /** What a draft issue must not contain. Default: this machine's home, user and token files. */
  readonly privacy?: () => Privacy
}

export const RECOVERY_DEBOUNCE_MS = 1000

/** The repo's examples/, where the samples live when the server runs from source. */
export const REPO_SAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")

/** This machine's clock and timers, for recovery copies. */
const systemClock: RecoveryClock = {
  now: () => Date.now(),
  after: (ms, fire) => {
    const timer = setTimeout(fire, ms)
    return () => clearTimeout(timer)
  },
}

export const createSession = (options: SessionOptions): Session =>
  Effect.runSync(
    makeSession({
      workDir: resolve(options.workDir),
      scratchDir: options.scratchDir ?? mkdtempSync(join(tmpdir(), "loadpath-session-")),
      sweepLimit: options.sweepLimit ?? DEFAULT_SWEEP_LIMIT,
      allowedRoots: (options.allowedRoots ?? []).map((root) => resolve(root)),
      samplesDir: resolve(options.samplesDir ?? REPO_SAMPLES),
      recovery:
        options.recoveryDir === undefined
          ? null
          : {
              dir: resolve(options.recoveryDir),
              debounceMs: options.recoveryDebounceMs ?? RECOVERY_DEBOUNCE_MS,
              clock: options.recoveryClock ?? systemClock,
            },
      privacy: options.privacy ?? machinePrivacy,
    }).pipe(
      Effect.provide(
        nodeLayer(toolsLayer(toolsOf(options.tools)), {
          printPdf: options.printPdf ?? chromiumPrinter(),
          paper: options.paper ?? paperFor(systemLocale()),
        }),
      ),
    ),
  )
