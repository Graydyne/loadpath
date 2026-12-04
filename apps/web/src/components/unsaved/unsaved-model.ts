import {
  type StudySnapshot,
  type TimeZoneOptions,
  formatTime,
  hasUnsavedChanges,
} from "@loadpath/contracts"

type Revisions = Pick<StudySnapshot, "revision" | "savedRevision">

/**
 * Whether closing the tab should ask first. The desktop app asks in its own dialog (Save, Don't
 * Save, Cancel), and a page that blocked its unload there would stop the window closing silently.
 */
export const blocksUnload = (snapshot: Revisions | null, desktop: boolean): boolean =>
  !desktop && snapshot !== null && hasUnsavedChanges(snapshot)

/** "Restore unsaved changes from 9:11 PM?", in the person's own clock (formatTime). */
export const restoreQuestion = (
  savedAt: string,
  now: Date = new Date(),
  zone: TimeZoneOptions = {},
): string => `Restore unsaved changes from ${formatTime(savedAt, now, zone)}?`
