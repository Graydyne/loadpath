import { Result } from "effect"
import type { RecoveryClock } from "../state.ts"
import type { Library } from "./library.ts"
import type { Pictures } from "./picture.ts"

/*
 * Pictures for the projects list, made in the background one at a time: a study open in a tab is
 * drawn from its session after it changes; a study nobody has open is opened in a session of its
 * own (no autosave writes, since opening changes nothing), drawn, and let go. A picture is named
 * by what it shows (Library.pictureOf), so one that is current is never drawn again.
 */

export interface PictureSource {
  /** The session that has `study` open draws it; null when no tab has it open. */
  readonly open: (study: string) => (() => Result.Result<Pictures, unknown> | null) | null
  /** Open `study` out of sight and draw it; null when it cannot be (no part, a broken file). */
  readonly unopened: (study: string) => Promise<Pictures | null>
}

export interface Thumbnails {
  /** Make sure `study` has a current picture, soon. */
  readonly request: (study: string) => void
  /** Settles once nothing is waiting (tests). */
  readonly idle: () => Promise<void>
  /** Pictures that were made, by study: the lobby lists again. */
  readonly onMade: (listener: (study: string) => void) => () => void
  /** The workspace ends: the picture being drawn finishes, and none is drawn after this. */
  readonly stop: () => Promise<void>
}

export const createThumbnails = (
  library: Library,
  clock: RecoveryClock,
  source: PictureSource,
): Thumbnails => {
  const waiting = new Set<string>()
  const listeners = new Set<(study: string) => void>()
  let working: Promise<void> | null = null
  let stopped = false

  const one = async (study: string) => {
    const wanted = await library.pictureOf(study)
    // Stopped meanwhile: opening the study would make a session in a workspace that has ended.
    if (stopped) return
    if (wanted === null || wanted.thumb?.endsWith(`-${wanted.stamp}`) === true) return
    const draw = source.open(study)
    let pictures: Pictures | null = null
    if (draw !== null) {
      const drawn = draw()
      // Busy (a job running): the job's end asks again.
      if (drawn === null) return
      pictures = Result.isSuccess(drawn) ? drawn.success : null
    } else pictures = await source.unopened(study)
    if (pictures === null) return
    await library.storePicture(study, wanted.stamp, pictures)
    for (const listener of listeners) listener(study)
  }

  const drain = async () => {
    for (;;) {
      const [next] = waiting
      if (next === undefined) return
      waiting.delete(next)
      try {
        await one(next)
      } catch (error) {
        console.warn(`Could not draw the picture of ${next}:`, error)
      }
      // Leave the machine to the person between pictures.
      await new Promise<void>((resolve) => {
        clock.after(50, resolve)
      })
    }
  }

  const idle = async () => {
    for (let w = working; w !== null; w = working) await w
  }

  const start = () => {
    if (working !== null || stopped) return
    working = drain().finally(() => {
      working = null
      // Asked for while the last one finished.
      if (waiting.size > 0) start()
    })
  }

  return {
    request: (study) => {
      if (stopped) return
      waiting.add(study)
      start()
    },
    idle,
    onMade: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    stop: async () => {
      stopped = true
      waiting.clear()
      await idle()
    },
  }
}
