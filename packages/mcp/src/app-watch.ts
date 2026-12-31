import {
  type AgentPortAuthor,
  type LoadpathError,
  type StudySnapshot,
  type TabView,
  hasUnsavedChanges,
  holdsNothing,
  isRecord,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { Backend, BridgedBackend } from "./backend.ts"
import type { ToolDef } from "./tool.ts"

/*
 * A session that started without the app moves to it when one appears, so a person who opens
 * Loadpath a minute later still sees the work. It moves only when nothing can be lost: while its
 * study is empty, or with a study_open once the study is saved. Otherwise the agent is told, once,
 * that the app is open and how to carry on there.
 */

/** An app that answers, before anything is asked of it. */
export interface FoundApp {
  readonly backend: BridgedBackend
  /** Work in a tab of the agent's own: the one the user has in front stays theirs. */
  readonly takeTab: (author: AgentPortAuthor) => Promise<Result.Result<TabView, LoadpathError>>
}

export interface AppWatch {
  /** Look for a running app, opening none: null when none answers; an app that refuses says why. */
  readonly look: () => Promise<Result.Result<FoundApp, LoadpathError> | null>
}

/** What a look led to: the backend to use from now on, and what to tell the agent. */
interface Look {
  readonly backend: Backend
  readonly note: string | null
}

const MOVED = (tab: TabView): string =>
  `The Loadpath app is open now, so this session moved there: your work shows in its own tab, ${tab.title}, and the user's tab is as they left it. Tell them. The tabs tool lists and shows tabs. Relative paths now start in the app's projects folder, so give full paths.`

const STAYED =
  "The Loadpath app is open now, but this study is not in it. To carry on there, save it with study_save, then open that file by its full path with study_open: it opens in the app and your work goes on there. Until then nothing shows in the app; tell the user."

const refusal = (error: LoadpathError): string =>
  `The Loadpath app is open, but this session is not in it. ${error.message} ${error.fix}`

/** Whether a call puts another study in this one's place: study_open with a path, no copy. */
export const opensStudy = (tool: ToolDef | undefined, args: unknown): boolean =>
  tool?.sends.includes("study.open") === true &&
  isRecord(args) &&
  typeof args["path"] === "string" &&
  args["copy"] === undefined

/** Whether the study can be left behind without losing or splitting it. */
const canLeave = (snapshot: StudySnapshot, opens: boolean): boolean =>
  holdsNothing(snapshot) || (opens && snapshot.run.state === "idle" && !hasUnsavedChanges(snapshot))

/** Follow the app for one server: each look says a thing once, until it changes. */
export const followApp = (watch: AppWatch | undefined) => {
  let said: string | null = null
  const once = (note: string): string | null => {
    if (note === said) return null
    said = note
    return note
  }
  return async (backend: Backend, opens: boolean, author: AgentPortAuthor): Promise<Look> => {
    if (watch === undefined || backend.mode === "bridged") return { backend, note: null }
    const found = await watch.look()
    if (found === null) {
      said = null
      return { backend, note: null }
    }
    if (Result.isFailure(found)) return { backend, note: once(refusal(found.failure)) }
    const app = found.success
    const snapshot = await backend.snapshot()
    if (Result.isFailure(snapshot) || !canLeave(snapshot.success, opens)) {
      await app.backend.close()
      return { backend, note: once(STAYED) }
    }
    const tab = await app.takeTab(author)
    if (Result.isFailure(tab)) {
      await app.backend.close()
      return { backend, note: once(refusal(tab.failure)) }
    }
    return { backend: app.backend, note: MOVED(tab.success) }
  }
}
