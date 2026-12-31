import { basename, join } from "node:path"
import { type StudySnapshot, hasUnsavedChanges, personWords } from "@loadpath/contracts"
import type { Session } from "@loadpath/server"

/*
 * The question before the window closes or the app quits with unsaved changes: Save, Don't Save
 * or Cancel. The dialogs are a port (main.ts gives Electron's), so the decisions are tested
 * against a real session without a window.
 */

export type CloseChoice = "save" | "discard" | "cancel"

export interface UnsavedPrompt {
  /** "Save changes to <study>?" */
  readonly ask: (study: string) => Promise<CloseChoice>
  /** Where to save a study that has no file yet; null when the person cancels. */
  readonly chooseFile: (defaultPath: string) => Promise<string | null>
  /** Saving failed: say why (the app stays open). */
  readonly failed: (message: string) => Promise<void>
}

export interface UnsavedGuard {
  /** Whether closing now would lose changes the person has not answered for. */
  readonly needsPrompt: () => boolean
  /** Ask when needed; true when the window may close or the app may quit. */
  readonly confirm: () => Promise<boolean>
}

const person = { kind: "human", name: "Loadpath" } as const

/** How the question names the study: its file, else its name, else "Untitled study". */
const studyLabel = (snapshot: StudySnapshot): string =>
  snapshot.file !== null ? basename(snapshot.file) : (snapshot.name ?? "Untitled study")

export const createUnsavedGuard = (options: {
  /** Every tab's session, left to right: each with unsaved changes is asked about in turn. */
  readonly sessions: () => readonly Session[]
  /** The study folder: a study never saved is offered a file there. */
  readonly workDir: string
  readonly prompt: UnsavedPrompt
}): UnsavedGuard => {
  const { prompt } = options
  /** Per session, the revision the person chose not to save; asking again about it would nag. */
  const letGo = new WeakMap<Session, number>()
  let asking: Promise<boolean> | null = null

  const unanswered = (session: Session) => {
    const snapshot = session.snapshot()
    return hasUnsavedChanges(snapshot) && snapshot.revision !== letGo.get(session)
  }
  const needsPrompt = () => options.sessions().some(unanswered)

  const save = async (session: Session, snapshot: StudySnapshot): Promise<boolean> => {
    const path =
      snapshot.file ??
      (await prompt.chooseFile(
        join(options.workDir, `${snapshot.name ?? "Untitled"}.loadpath.json`),
      ))
    if (path === null) return false
    const reply = await session.execute({ cmd: "study.save", path }, person)
    if (!reply.ok) {
      await prompt.failed(personWords(`${reply.error.message} ${reply.error.fix}`))
      return false
    }
    // Saved: the recovery copy is deleted now rather than after the debounce.
    await session.recovery.flush()
    return true
  }

  const askAbout = async (session: Session): Promise<boolean> => {
    const snapshot = session.snapshot()
    switch (await prompt.ask(studyLabel(snapshot))) {
      case "cancel":
        return false
      case "discard":
        letGo.set(session, snapshot.revision)
        await session.recovery.discard("own")
        return true
      case "save":
        return save(session, snapshot)
    }
  }

  /** One question per tab with unsaved changes, left to right; Cancel on any stops. */
  const ask = async (): Promise<boolean> => {
    for (const session of options.sessions().filter(unanswered))
      if (!(await askAbout(session))) return false
    return true
  }

  return {
    needsPrompt,
    confirm: () => {
      if (!needsPrompt()) return Promise.resolve(true)
      // A close and a quit at once share one question.
      asking ??= ask().finally(() => {
        asking = null
      })
      return asking
    },
  }
}
