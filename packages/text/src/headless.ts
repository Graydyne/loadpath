/*
 * What an agent and a person are told when work runs without the app: the same words from the CLI
 * and the MCP server, so neither can be silently headless.
 */

export interface Headless {
  /**
   * "ci": CI is set. "flag": --headless, or LOADPATH_HEADLESS. "no-app": it is neither running nor
   * installed. "no-answer": it is there but did not answer. "command": the command never uses it.
   */
  readonly reason: "ci" | "flag" | "no-app" | "no-answer" | "command"
  /** The reason in words that follow "without the Loadpath app": "CI is set". */
  readonly why: string
}

/** For a command that ran: `see` says how to look at its study in the app. */
export const ranHeadless = ({ why }: Headless, see: string): string =>
  `Ran without the Loadpath app (${why}), so nothing shows there. ${see}`

/** For a session an agent works in. */
export const workingHeadless = ({ why }: Headless): string =>
  `This session works without the Loadpath app (${why}), so the user sees none of it there. Tell them so, and save the study so they can open it.`
