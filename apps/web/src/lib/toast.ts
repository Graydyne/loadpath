import { personWords } from "@loadpath/contracts"
// oxlint-disable-next-line no-restricted-imports -- this file is the one way to sonner's toast
import { toast } from "sonner"

/*
 * The one way the app shows a toast. A toast says that something happened: one line, perhaps a
 * description, and at most one action. A choice between two things is a dialog, and a lasting
 * state (a broken file, a missing setting) belongs on the panel where it is seen, not in a toast.
 *
 * `Notice` allows one `action` and nothing else, so no toast carries two buttons or a custom
 * row (test/toast-shape.test.ts checks the type). .oxlintrc.json keeps sonner's `toast` to this
 * file, and components/ui/sonner.tsx lays the action under the text, so the text has the width.
 */

interface ToastAction {
  readonly label: string
  readonly onClick: () => void
}

export interface Notice {
  readonly tone?: "info" | "error"
  readonly message: string
  readonly description?: string
  readonly action?: ToastAction
  readonly duration?: number
}

export const notify = (said: Notice): void => {
  // Many of these carry the server's own error, written for agents too.
  const description = personWords(said.description ?? "")
  const notice = {
    ...said,
    message: personWords(said.message) || "That could not be done.",
    description: description === "" ? undefined : description,
  }
  const options = {
    // Named by what it says, so the same notice again updates the toast already showing instead
    // of stacking a copy that slides in on top of it (sonner updates a toast by its id).
    id: `${notice.tone ?? "info"}:${notice.message}`,
    ...(notice.description === undefined ? {} : { description: notice.description }),
    ...(notice.action === undefined ? {} : { action: notice.action }),
    ...(notice.duration === undefined ? {} : { duration: notice.duration }),
  }
  if (notice.tone === "error") toast.error(notice.message, options)
  else toast(notice.message, options)
}

/** Clear every toast (the gallery, between states). */
export const dismissToasts = (): void => {
  toast.dismiss()
}
