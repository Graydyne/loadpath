import type { IssueDraft } from "@loadpath/contracts"

/** diagnostics.report: the link to file the draft, and what the person still does by hand. */
export const formatIssueDraft = (draft: IssueDraft): string =>
  [
    "Drafted an issue for you to file; nothing was sent.",
    `Open this link, read the draft and press Submit: ${draft.url}`,
    ...(draft.file === null
      ? []
      : [`The draft is too long for a link, so it is in ${draft.file}: paste it into the issue.`]),
    ...draft.attach.map((path) => `Attach by hand: ${path}`),
  ].join("\n")
