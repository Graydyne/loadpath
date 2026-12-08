import { type LoadpathError, loadpathError, plural } from "@loadpath/contracts"
import { Result } from "effect"
import type { Recorded, Study } from "./model"

/**
 * Undo/redo as a stack of immutable snapshots. Snapshots share structure, so this is cheap, and
 * it is trivially correct for every command including geometry imports.
 */
export interface Timeline {
  readonly past: readonly Study[]
  readonly present: Study
  readonly future: readonly Study[]
}

/** How far one undo or redo moves: a number of changes, or through a history entry (inclusive). */
export type HistoryMove = { readonly steps: number } | { readonly to: string }

/** The result of a move: the new timeline and the changes it reverted or replayed, in that order. */
export interface Moved {
  readonly timeline: Timeline
  readonly entries: readonly Recorded[]
}

export const startTimeline = (study: Study): Timeline => ({ past: [], present: study, future: [] })

/** Record a new present state; clears redo. */
export const commit = (timeline: Timeline, next: Study): Timeline => ({
  past: [...timeline.past, timeline.present],
  present: next,
  future: [],
})

/** Replace the present without an undo step (e.g. attaching geometry on study.open). */
export const replacePresent = (timeline: Timeline, next: Study): Timeline => ({
  ...timeline,
  present: next,
})

const nothingToUndo = (message: string, fix: string): LoadpathError =>
  loadpathError("NothingToUndo", message, fix)

const nothingToRedo = (message: string, fix: string): LoadpathError =>
  loadpathError("NothingToRedo", message, fix)

const CHANGES = { one: "change", other: "changes" }

/** How many states back the move goes. */
const undoSteps = (timeline: Timeline, move: HistoryMove): Result.Result<number, LoadpathError> => {
  const available = timeline.past.length
  if (available === 0) {
    // A study opened from a file lists its history, but undo reaches back only to the opening.
    return Result.fail(
      timeline.present.history.length > 0
        ? nothingToUndo(
            "Changes saved before the study was opened can't be undone, and none has been made since.",
            "Change the study back by hand: item.update, item.remove, or set the value again.",
          )
        : nothingToUndo(
            "There is nothing to undo.",
            "Make a change first; undo reverts the most recent study change.",
          ),
    )
  }
  if ("steps" in move) {
    return move.steps <= available
      ? Result.succeed(move.steps)
      : Result.fail(
          nothingToUndo(
            `Cannot undo ${plural(move.steps, CHANGES)}: only ${available} can be undone.`,
            `Undo at most ${available} (history.undo with "steps": ${available}).`,
          ),
        )
  }
  const history = timeline.present.history
  const index = history.findIndex((e) => e.id === move.to)
  if (index === -1) {
    const newest = history.at(-1)?.id
    return Result.fail(
      nothingToUndo(
        `There is no applied change "${move.to}" to undo${newest === undefined ? "" : `; the newest is ${newest}`}.`,
        "Use an id from the study history (snapshot history[].id).",
      ),
    )
  }
  for (let k = 1; k <= available; k++) {
    if ((timeline.past[available - k]?.history.length ?? 0) <= index) return Result.succeed(k)
  }
  return Result.fail(
    nothingToUndo(
      `${move.to} was made before this study was opened, so it cannot be undone.`,
      `Undo at most ${available} (history.undo with "steps": ${available}), or change the study back by hand.`,
    ),
  )
}

/** How many states forward the move goes. */
const redoSteps = (timeline: Timeline, move: HistoryMove): Result.Result<number, LoadpathError> => {
  const available = timeline.future.length
  if (available === 0) {
    return Result.fail(
      nothingToRedo(
        "There is nothing to redo.",
        "Redo only follows an undo; a new change clears the redo stack.",
      ),
    )
  }
  if ("steps" in move) {
    return move.steps <= available
      ? Result.succeed(move.steps)
      : Result.fail(
          nothingToRedo(
            `Cannot redo ${plural(move.steps, CHANGES)}: only ${available} can be redone.`,
            `Redo at most ${available} (history.redo with "steps": ${available}).`,
          ),
        )
  }
  const k = timeline.future.findIndex((s) => s.history.at(-1)?.id === move.to)
  return k === -1
    ? Result.fail(
        nothingToRedo(
          `There is no undone change "${move.to}" to redo.`,
          "Redo only changes that were undone; history.redo without arguments redoes the next one.",
        ),
      )
    : Result.succeed(k + 1)
}

/** Undo one or more changes as one move. All or nothing: an impossible move changes nothing. */
export const undoMove = (
  timeline: Timeline,
  move: HistoryMove,
): Result.Result<Moved, LoadpathError> =>
  Result.map(undoSteps(timeline, move), (k) => {
    const cut = timeline.past.length - k
    const present = timeline.past[cut] ?? timeline.present
    return {
      timeline: {
        past: timeline.past.slice(0, cut),
        present,
        future: [...timeline.past.slice(cut + 1), timeline.present, ...timeline.future],
      },
      entries: timeline.present.history.slice(present.history.length).toReversed(),
    }
  })

/** Redo one or more undone changes as one move. All or nothing. */
export const redoMove = (
  timeline: Timeline,
  move: HistoryMove,
): Result.Result<Moved, LoadpathError> =>
  Result.map(redoSteps(timeline, move), (k) => {
    const present = timeline.future[k - 1] ?? timeline.present
    return {
      timeline: {
        past: [...timeline.past, timeline.present, ...timeline.future.slice(0, k - 1)],
        present,
        future: timeline.future.slice(k),
      },
      entries: present.history.slice(timeline.present.history.length),
    }
  })

/**
 * The changes the next undo would take back, oldest first: those the present has and the state
 * before it lacks (several for a study.apply). Null when there is nothing to undo.
 */
export const nextUndo = (timeline: Timeline): readonly Recorded[] | null => {
  const before = timeline.past.at(-1)
  return before === undefined ? null : timeline.present.history.slice(before.history.length)
}

/** The changes the next redo would replay, oldest first; null when there is nothing to redo. */
export const nextRedo = (timeline: Timeline): readonly Recorded[] | null => {
  const after = timeline.future[0]
  return after === undefined ? null : after.history.slice(timeline.present.history.length)
}

/** Undo the newest change. */
export const undo = (timeline: Timeline): Result.Result<Timeline, LoadpathError> =>
  Result.map(undoMove(timeline, { steps: 1 }), (m) => m.timeline)

/** Redo the newest undone change. */
export const redo = (timeline: Timeline): Result.Result<Timeline, LoadpathError> =>
  Result.map(redoMove(timeline, { steps: 1 }), (m) => m.timeline)
