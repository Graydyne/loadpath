import {
  type Author,
  type CommandName,
  type HumanOnlyCommandName,
  type LoadpathError,
  isHumanOnly,
  isPerson,
  loadpathError,
} from "@loadpath/contracts"

/*
 * What anyone but a person is told when they send a command only a person may send
 * (HUMAN_ONLY_COMMANDS). One entry per such command: a new one does not compile until it says what
 * to do instead. The fix speaks to an agent and to a person at a command line alike.
 */

const REFUSALS: { readonly [K in HumanOnlyCommandName]: readonly [string, string] } = {
  "agents.pause": [
    "Only a person can pause or resume agents.",
    "It is done in the Loadpath window, from the agent menu; an agent asks the user to do it.",
  ],
  "standards.use": [
    "Only a person can choose which company standards apply.",
    "It is done in the Loadpath window, in Settings; an agent asks the user to do it.",
  ],
  "proposal.accept": [
    "Only a person can accept a proposal.",
    "It is accepted in the Loadpath window; an agent waits for the user's answer (study_apply with propose waits for it).",
  ],
  "proposal.reject": [
    "Only a person can reject a proposal.",
    "It is rejected in the Loadpath window. To withdraw one, propose something else or change the setup; either drops it.",
  ],
  "project.delete": [
    "Only a person can move a project to the Trash.",
    "It is done in the Loadpath window, from the projects list; an agent asks the user to do it.",
  ],
}

/** Why `author` may not send `cmd`; null when they may. */
export const personOnly = (cmd: CommandName, author: Author): LoadpathError | null => {
  if (!isHumanOnly(cmd) || isPerson(author)) return null
  const [message, fix] = REFUSALS[cmd]
  return loadpathError("InvalidCommand", message, fix)
}
